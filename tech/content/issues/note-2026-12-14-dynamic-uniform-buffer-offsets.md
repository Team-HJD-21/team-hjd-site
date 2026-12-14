# 64바이트짜리 행렬을 왜 256바이트 간격으로 저장할까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## 행렬은 정확히 64바이트인데요

Vulkan으로 적 세 마리를 그립니다. 각 적의 모델 행렬을 하나의 버퍼에 연속해서 복사하고, 그릴 때마다 행렬의 시작 위치만 바꾸기로 했습니다. 첫 번째 적은 잘 나오는데 두 번째 적을 그릴 때 검증 레이어가 오프셋 정렬 오류를 보고합니다. 행렬 하나가 64바이트라면 0, 64, 128바이트에서 읽으면 되는 것 아닐까요?

오늘은 버퍼를 공유하면서도 그리기마다 다른 데이터 구간을 선택하는 방법을 살펴봅니다. 데이터 자체의 크기와 GPU가 허용하는 시작 위치의 간격은 서로 다른 제약입니다.

## 디스크립터는 데이터가 아니라 접근 방법입니다

**디스크립터(Descriptor)**는 셰이더가 접근할 리소스를 기술하는 정보입니다. 버퍼를 가리키는 디스크립터라면 버퍼 핸들, 시작 오프셋, 읽을 수 있는 범위가 포함됩니다. Vulkan의 `VkDescriptorBufferInfo`가 이 세 정보를 전달합니다.

**유니폼 버퍼(Uniform Buffer)**는 셰이더에서 읽기 전용으로 사용하는 상수 데이터를 담는 버퍼입니다. 모델 행렬을 적마다 다르게 전달하려면 적별 디스크립터 세트를 미리 만들어 바인딩할 수도 있습니다. 다른 선택은 하나의 큰 버퍼에 행렬을 넣고, 하나의 동적 유니폼 버퍼 디스크립터를 여러 그리기 명령에서 공유하는 것입니다.

Vulkan 1.0부터 제공되는 `VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER_DYNAMIC`은 디스크립터를 갱신하지 않고 바인딩 시점에 **동적 오프셋(Dynamic Offset)**을 전달하는 방식입니다. 실제 시작 위치는 디스크립터의 기본 오프셋과 동적 오프셋의 합이고, 읽는 범위는 디스크립터에 지정된 크기 그대로입니다. [Vulkan Guide](https://docs.vulkan.org/guide/latest/descriptor_dynamic_offset.html)와 [vkCmdBindDescriptorSets 명세](https://docs.vulkan.org/refpages/latest/refpages/source/vkCmdBindDescriptorSets.html)에 이 규칙이 정의되어 있습니다.

## 시작 위치의 정렬을 따로 계산합니다

이번 예제에서는 셰이더가 32비트 부동소수점 16개로 구성된 열 우선 모델 행렬 하나를 읽습니다. GLSL의 std140 레이아웃에서 이 mat4의 크기는 64바이트입니다. 장치의 `minUniformBufferOffsetAlignment`가 256이라고 가정하겠습니다. 실제 값은 장치마다 다르므로 반드시 조회해야 합니다.

**정렬(Alignment)**은 주소나 오프셋이 특정 단위의 배수여야 한다는 조건입니다. Vulkan에서는 유니폼 버퍼 디스크립터의 기본 오프셋과 동적 오프셋이 각각 이 제한을 만족해야 합니다. 행렬의 크기가 64라고 해서 64바이트 오프셋을 사용할 수 있는 것은 아닙니다.

**스트라이드(Stride)**는 인접한 레코드 시작 위치 사이의 거리입니다. 데이터 크기 S를 정렬 단위 A의 배수로 올림하면 스트라이드를 얻습니다.

`stride = ceil(S / A) × A`

64바이트를 256의 배수로 올림하면 256바이트입니다. 적 세 마리의 위치는 다음과 같습니다. 범위의 끝은 포함하지 않습니다.

| 적 | 동적 오프셋 | 읽는 범위 | 슬롯 크기 |
|---|---:|---|---:|
| 0 | 0 | [0, 64) | 256 |
| 1 | 256 | [256, 320) | 256 |
| 2 | 512 | [512, 576) | 256 |

![세 모델 행렬의 데이터 64바이트와 정렬용 여유 영역 192바이트, 각 슬롯의 시작 오프셋 0 256 512 비교](assets/aligned-slots.svg)

*직접 제작한 개념도입니다. 256바이트 정렬 장치를 가정한 계산이며 실제 GPU 메모리 캡처가 아닙니다.*

세 슬롯을 완전한 크기로 예약하면 768바이트입니다. 실제 행렬 데이터는 192바이트, 슬롯 안의 여유 공간은 576바이트입니다. 마지막 슬롯 뒤의 여유 공간을 예약하지 않는다면 이 예제에서 버퍼의 논리적 최소 크기는 576바이트입니다. 여기서는 프레임별 슬롯 계산을 단순화하려고 768바이트를 사용합니다. 실제 메모리 할당 크기는 버퍼 메모리 요구 사항과 할당 정책 때문에 이 숫자와 다를 수 있습니다.

## Vulkan 코드로 연결해 봅니다

먼저 정렬을 조회합니다. 아래는 실제 C++ Vulkan API 사용 예제입니다. Vulkan 헤더, 초기화된 physicalDevice, device, 적절한 사용 플래그의 buffer, 호환되는 pipelineLayout과 descriptorSet, 기록 중인 cmd가 준비되었다고 가정합니다. 예제는 한 프레임의 세 행렬만 다루며 메모리 할당 및 초기화 전체 코드는 아닙니다.

```cpp
VkPhysicalDeviceProperties props{};
vkGetPhysicalDeviceProperties(physicalDevice, &props);

const VkDeviceSize size = 64;
const VkDeviceSize alignment =
    props.limits.minUniformBufferOffsetAlignment;
const VkDeviceSize stride =
    ((size + alignment - 1) / alignment) * alignment;
const VkDeviceSize bufferSize = 3 * stride;
```

장치가 반환하는 정렬 값은 2의 거듭제곱입니다. 예제에서는 작은 고정 크기만 사용합니다. 일반적인 가변 할당기에서는 올림과 곱셈의 오버플로도 검사해야 합니다. 버퍼는 `VK_BUFFER_USAGE_UNIFORM_BUFFER_BIT`로 생성하고, 행렬을 0, stride, 2 × stride 위치에 각각 복사합니다. CPU의 구조체 크기와 셰이더의 블록 배치가 맞는지도 별도로 확인합니다.

디스크립터 세트 레이아웃의 binding 0과 디스크립터 풀을 동적 유니폼 버퍼 타입으로 구성한 뒤 한 번 갱신합니다. 여기서는 set 0에 동적 디스크립터 하나만 있다고 가정합니다.

```cpp
VkDescriptorBufferInfo info{};
info.buffer = buffer;
info.offset = 0;
info.range = size;

VkWriteDescriptorSet write{};
write.sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
write.dstSet = descriptorSet;
write.dstBinding = 0;
write.descriptorCount = 1;
write.descriptorType =
    VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER_DYNAMIC;
write.pBufferInfo = &info;
vkUpdateDescriptorSets(device, 1, &write, 0, nullptr);
```

그리기마다 같은 세트를 바인딩하되 오프셋을 바꿉니다. 그래픽 파이프라인과 정점 입력 등 필요한 상태는 유효하게 설정되어 있어야 합니다.

```cpp
for (uint32_t i = 0; i < 3; ++i) {
    const VkDeviceSize offset64 = i * stride;
    // Check before narrowing to Vulkan's uint32_t offset.
    if (offset64 > UINT32_MAX) {
        // Abort recording this example; handle the error.
        throw std::overflow_error("dynamic offset");
    }
    const uint32_t offset = static_cast<uint32_t>(offset64);

    vkCmdBindDescriptorSets(
        cmd, VK_PIPELINE_BIND_POINT_GRAPHICS,
        pipelineLayout, 0, 1, &descriptorSet,
        1, &offset);

    vkCmdDraw(cmd, vertexCount, 1, 0, 0);
}
```

위 코드는 `<cstdint>`, `<stdexcept>` 및 Vulkan 헤더를 사용하는 부분 예제입니다. 셰이더는 동적 오프셋을 직접 계산할 필요가 없습니다. 다음은 정점 셰이더의 관련 선언과 사용 부분입니다.

```glsl
layout(set = 0, binding = 0, std140) uniform Object {
    mat4 model;
} obj;

// Inside main(), after obtaining the vertex position:
gl_Position = viewProjection * obj.model * vec4(position, 1.0);
```

`viewProjection`과 `position`의 선언은 생략했습니다. 동적 타입은 호스트의 디스크립터 설정에 나타나며 GLSL에서 별도의 dynamic 키워드를 붙이지 않습니다. 공식 [Khronos Dynamic Uniform Buffers 예제](https://docs.vulkan.org/samples/latest/samples/api/dynamic_uniform_buffers/README.html)도 여러 모델 행렬을 하나의 버퍼에 배치하고 바인딩 오프셋을 변경합니다. 위 코드는 원리를 분리해 새로 작성한 것이며 실제 Vulkan 실행 및 GPU 측정은 하지 않았습니다.

## 범위와 수명은 여전히 검사해야 합니다

정렬이 맞는다고 모두 유효한 것은 아닙니다. 기본 오프셋 + 동적 오프셋 + range가 버퍼 크기를 넘지 않아야 합니다. `range`는 `maxUniformBufferRange` 제한도 만족해야 합니다. `VK_WHOLE_SIZE`를 사용한 동적 디스크립터에는 0이 아닌 동적 오프셋을 전달할 수 없으므로 예제에서는 64라는 명시적인 범위를 사용합니다.

동적 디스크립터가 여러 개라면 `pDynamicOffsets`에 세트 번호, 바인딩 번호, 배열 요소 순서대로 각각 값을 넣어야 합니다. 하나의 오프셋을 모든 동적 바인딩에 적용하는 API가 아닙니다.

또한 오프셋은 읽을 위치를 선택할 뿐입니다. GPU가 아직 읽고 있는 영역에 다음 프레임의 데이터를 덮어쓰지 않도록 프레임별 영역과 완료 동기화를 관리해야 합니다. 호스트 비일관 메모리라면 필요한 flush도 수행합니다. 디스크립터 재사용이 데이터 수명 문제까지 해결해 주지는 않습니다.

## 어떤 구조를 선택하면 좋을까요?

동적 오프셋은 객체마다 별도의 디스크립터 세트를 갱신하는 구조에 비해 디스크립터 관리를 단순화할 수 있습니다. 반면 이번 예제의 세 그리기 명령과 세 번의 바인딩 자체가 없어지지는 않습니다. 정렬 단위가 데이터보다 큰 장치라면 메모리 여유 공간도 커집니다.

객체가 아주 많고 같은 파이프라인으로 그리는 경우에는 셰이더가 인스턴스 인덱스로 행렬 배열을 읽게 하는 방식도 비교할 만합니다. 스토리지 버퍼나 인스턴스 입력을 사용하면 객체마다 동적 오프셋을 바인딩하지 않는 구조를 만들 수 있습니다. 대신 셰이더의 배열 레이아웃, 버퍼 한도, 접근 패턴, 드로우 구조가 달라집니다. 작은 유니폼을 전달하는 push constant도 장치 한도와 파이프라인 레이아웃을 고려할 수 있는 선택지입니다.

특정 방식이 항상 빠르다고 결론내리기보다 CPU의 디스크립터 갱신 및 명령 기록 비용, 바인딩 횟수, 버퍼 예약 크기, GPU 실행 시간을 따로 측정하세요.

## 오늘 얻어갈 것

64바이트는 행렬의 데이터 크기이고 256바이트는 이 예제의 장치가 요구하는 시작 위치의 정렬 단위입니다. 하나의 디스크립터를 공유하더라도 각 행렬을 0, 256, 512바이트에 배치하고 범위를 64바이트로 지정해야 합니다.

실제 코드에서 장치의 정렬 값, CPU 복사 위치, 동적 오프셋, range를 함께 기록해 보세요. Vulkan 검증 레이어의 `VUID-vkCmdBindDescriptorSets-pDynamicOffsets-01971`은 유니폼 버퍼 동적 오프셋의 정렬 조건을 확인하는 단서입니다. 프레임 캡처에서는 각 드로우에 바인딩된 버퍼와 오프셋이 예상한 모델 행렬을 가리키는지 살펴보면 됩니다. 성능 개선 여부는 별도로 프로파일링합니다.

## 출처

- [Khronos Vulkan Guide — Descriptor Dynamic Offset](https://docs.vulkan.org/guide/latest/descriptor_dynamic_offset.html): 기본 오프셋, 동적 오프셋, 범위 및 정렬.
- [Khronos Vulkan Reference — vkCmdBindDescriptorSets](https://docs.vulkan.org/refpages/latest/refpages/source/vkCmdBindDescriptorSets.html): Vulkan 1.0 API, 오프셋 순서와 유효 사용 조건.
- [Khronos Vulkan Reference — VkPhysicalDeviceLimits](https://docs.vulkan.org/refpages/latest/refpages/source/VkPhysicalDeviceLimits.html): 장치별 정렬 및 유니폼 버퍼 범위 한도.
- [Khronos Vulkan Samples — Dynamic Uniform buffers](https://docs.vulkan.org/samples/latest/samples/api/dynamic_uniform_buffers/README.html): 실제 모델 행렬 배치 사례.

자료 확인일: 2026-12-14. 예제의 바이트 계산은 가정에 따른 값이며 실제 Vulkan 프로그램의 벤치마크가 아닙니다.
