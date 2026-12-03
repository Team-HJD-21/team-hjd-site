# GPU가 아직 그리는 중인데 다음 프레임의 데이터를 써도 될까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## 다음 프레임의 카메라는 이미 움직였습니다

카메라 행렬을 GPU가 읽을 수 있는 버퍼에 넣고 그리기 명령을 제출했다고 해 보겠습니다. CPU는 바로 다음 프레임의 카메라 행렬을 계산합니다. 그런데 같은 버퍼를 새 행렬로 덮어쓰면 GPU가 아직 이전 프레임의 행렬을 읽고 있을 수 있습니다. GPU가 끝날 때마다 CPU를 기다리게 하면 안전하지만, 두 프로세서가 번갈아 쉬게 됩니다.

오늘은 프레임마다 임시 데이터를 보관하는 슬롯을 두 개로 늘려 이 문제를 해결해 보겠습니다. 중요한 것은 슬롯의 개수보다 **언제 그 슬롯을 다시 사용할 수 있느냐**입니다.

## 제출은 완료가 아닙니다

**진행 중인 프레임(Frames in Flight)**은 CPU가 준비 중이거나 GPU에 제출한 뒤 관련 작업이 아직 끝나지 않은 프레임을 뜻하는 설계 개념입니다. 여기서는 CPU가 재사용할 수 없는 프레임 슬롯의 수를 기준으로 제한합니다. Vulkan의 [Frames in flight 튜토리얼(SDK 1.4.341.1 문서)](https://vulkan.lunarg.com/doc/view/1.4.341.1/windows/antora/tutorial/latest/03_Drawing_a_triangle/03_Drawing/03_Frames_in_flight.html)은 여러 프레임의 작업을 겹쳐 처리하는 구성을 설명합니다.

**펜스(Fence)**는 제출한 GPU 작업의 완료를 CPU에서 확인할 수 있게 하는 동기화 객체입니다. Vulkan의 `vkQueueSubmit`에 펜스를 전달하면 해당 제출과 연관된 작업이 완료될 때 신호 상태가 됩니다. CPU는 `vkWaitForFences`로 그 상태를 기다릴 수 있습니다. GPU에 명령을 보낸 함수가 반환됐다는 사실 자체는 GPU의 작업 완료를 뜻하지 않습니다.

카메라 행렬을 넣는 유니폼 버퍼(Uniform Buffer), 명령 버퍼(Command Buffer), 프레임별 임시 할당 등을 하나의 프레임 슬롯(Frame Slot)에 묶어 생각해 보세요. 슬롯 0의 작업이 끝나지 않아도 슬롯 1에 독립된 데이터를 쓰는 것은 가능합니다. 하지만 슬롯 0으로 돌아갈 때는 이전 사용이 완료됐는지 확인해야 합니다.

## CPU 4ms, GPU 8ms의 작은 시간표

CPU는 각 프레임 준비에 4ms, GPU는 제출된 각 프레임 처리에 8ms가 걸린다고 가정합니다. GPU 작업은 하나씩 순서대로 실행되고 CPU와 GPU는 서로 독립적으로 일할 수 있습니다. 제출 비용, 화면 표시, 스케줄링 및 메모리 전송의 별도 시간은 제외합니다. 실제 장비의 측정값이 아닙니다.

슬롯 하나라면 첫 프레임 F0의 CPU 준비는 0~4ms, GPU 처리는 4~12ms입니다. CPU는 12ms까지 기다린 다음 F1을 준비합니다. 따라서 GPU도 다음 제출을 기다리며 12~16ms 동안 쉽니다.

슬롯 두 개라면 CPU는 4ms에 F0을 제출한 직후 슬롯 1에 F1을 준비할 수 있습니다. 8ms에 F1을 제출하지만 GPU가 F0을 처리 중이므로 F1은 12ms부터 실행됩니다. CPU는 F2를 위해 슬롯 0으로 돌아오며, 이때 F0이 끝나는 12ms까지는 기다려야 합니다.

| 프레임 | 슬롯 하나 CPU / GPU (ms) | 슬롯 두 개 CPU / GPU (ms) |
| --- | --- | --- |
| F0 | 0~4 / 4~12 | 0~4 / 4~12 |
| F1 | 12~16 / 16~24 | 4~8 / 12~20 |
| F2 | 24~28 / 28~36 | 12~16 / 20~28 |

![슬롯 하나에서는 GPU 작업 사이에 4ms 공백이 생기지만 두 슬롯에서는 GPU가 4ms부터 28ms까지 연속으로 처리하는 시간표](assets/frame-overlap.svg)

*직접 제작한 개념도입니다. 동일한 CPU 4ms, GPU 8ms 조건에서 슬롯의 재사용 대기만 바꿨습니다. 화면 표시 시간이나 실측 FPS가 아닙니다.*

세 프레임이 끝나는 시각은 36ms와 28ms입니다. 두 슬롯에서 F1은 CPU가 제출한 8ms부터 GPU가 시작하는 12ms까지 큐에서 기다립니다. 즉 GPU의 놀고 있는 시간을 줄이는 대신 일부 프레임은 제출 후 기다리는 시간이 생깁니다.

이 단순 모델의 정상 상태 처리 간격은 슬롯 하나에서 12ms, 두 슬롯에서 8ms입니다. 프레임을 무한히 많이 미리 준비한다고 GPU의 처리 자체가 8ms보다 빨라지지는 않습니다.

## 작은 C++17 모델로 재사용 조건을 확인합니다

아래는 GPU API를 호출하지 않는 독립 실행형 C++17 예제입니다. 완료 시각을 기록한 배열이 펜스의 역할을 대신합니다. 실제 GPU에서는 미래의 완료 시각을 알 수 없으므로 이런 계산 대신 펜스 신호를 확인해야 합니다.

```cpp
#include <algorithm>
#include <cassert>
#include <vector>

struct Frame {
    int cpuBegin, cpuEnd, gpuBegin, gpuEnd;
};

std::vector<Frame> Simulate(int slotCount) {
    assert(slotCount > 0);
    std::vector<int> available(slotCount, 0);
    std::vector<Frame> result;
    int cpu = 0, gpu = 0;

    for (int i = 0; i < 3; ++i) {
        int slot = i % slotCount;
        int begin = std::max(cpu, available[slot]);
        int submit = begin + 4;
        int startGpu = std::max(gpu, submit);
        int finish = startGpu + 8;
        result.push_back({begin, submit, startGpu, finish});
        available[slot] = finish;
        cpu = submit;
        gpu = finish;
    }
    return result;
}

int main() {
    auto one = Simulate(1);
    auto two = Simulate(2);
    assert(one[2].gpuEnd == 36);
    assert(two[2].gpuEnd == 28);
    assert(two[1].cpuBegin == 4);
    assert(two[2].cpuBegin == two[0].gpuEnd);
    assert(two[1].gpuBegin - two[1].cpuEnd == 4);
}
```

핵심은 `i % slotCount`가 슬롯의 위치만 선택한다는 점입니다. 실제 재사용 가능 여부는 `available[slot]`로 별도 판단합니다. 배열을 순환한다고 자동으로 안전해지지는 않습니다.

## Vulkan에서 어떤 펜스를 기다릴까요?

Vulkan 1.0부터 제공되는 [vkWaitForFences](https://docs.vulkan.org/refpages/latest/refpages/source/vkWaitForFences.html)와 [vkResetFences](https://docs.vulkan.org/refpages/latest/refpages/source/vkResetFences.html)를 이용하면 슬롯 단위로 완료를 확인할 수 있습니다. 처음 사용하는 슬롯의 펜스는 `VK_FENCE_CREATE_SIGNALED_BIT`로 생성해 첫 대기가 즉시 끝나도록 구성할 수 있습니다.

아래는 실제 API 이름을 포함한 렌더 루프 의사 코드입니다. 초기화, 메모리 동기화, 이미지 레이아웃 전환 및 오류 복구의 전체 구현은 생략합니다.

```text
slot = frameNumber % framesInFlight
wait for slot.fence using vkWaitForFences
if wait failed: stop or recover

acquire image using vkAcquireNextImageKHR
if acquire requires swapchain rebuild: return without resetting fence

write slot's camera data
flush non-coherent mapped memory if necessary
record slot's command buffer for acquired image

reset slot.fence using vkResetFences
submit using vkQueueSubmit:
    wait on slot.acquireSemaphore at the required stage
    signal renderFinished[imageIndex]
    signal slot.fence on completion
if submit failed: stop or recover, do not wait forever

present using vkQueuePresentKHR:
    wait on renderFinished[imageIndex]
advance frameNumber
```

펜스를 초기화하는 시점도 중요합니다. 이미지 획득이 실패해 이번 프레임을 제출하지 않을 수도 있습니다. 이때 미리 펜스를 초기화해 버리면 다음 순환에서는 신호를 보낼 제출 자체가 없어서 대기가 끝나지 않을 수 있습니다. 실제 제출을 결정한 후에 초기화하고, 제출 실패를 정상적인 완료 대기로 넘기지 않아야 합니다.

또한 프레임 슬롯 번호와 화면에 표시할 스왑체인 이미지 번호는 같은 것이 아닙니다. 슬롯은 CPU/GPU 작업 자원의 재사용 단위이며, 이미지 번호는 표시 시스템이 획득 결과로 돌려주는 번호입니다.

**세마포어(Semaphore)**는 작업 사이의 진행 조건을 연결하는 동기화 객체입니다. 위 의사 코드에서는 GPU 제출이 끝났다는 신호를 화면 표시 작업이 기다립니다. 일반적인 제출 펜스를 기다렸다고 해서 표시 작업까지 해당 세마포어를 다 사용했다는 보장은 없습니다. [Khronos Vulkan Guide의 Swapchain Semaphore Reuse](https://docs.vulkan.org/guide/latest/swapchain_semaphore_reuse.html)는 표시 완료 대기용 세마포어를 스왑체인 이미지별로 관리하고, 해당 이미지를 다시 획득한 뒤 획득 신호를 기다리는 방식으로 재사용할 수 있다고 설명합니다. SDK 1.4.313부터 이 잘못된 재사용에 대한 검증 레이어 진단도 안내합니다.

공유 읽기 전용 텍스처까지 프레임마다 복제할 이유는 없습니다. 반대로 여러 큐에서 동일한 자원을 사용한다면 하나의 제출 펜스만으로 모든 사용이 끝났다고 가정해서는 안 됩니다. 그 자원을 사용하는 모든 작업의 완료와 올바른 메모리 동기화 조건을 고려해야 합니다.

## 슬롯을 더 늘리면 언제 좋을까요?

슬롯별 카메라·임시 데이터 영역이 256KiB라면 슬롯 하나는 256KiB, 두 개는 512KiB, 세 개는 768KiB를 예약합니다. 이 계산은 임시 영역만의 가정이며 전체 렌더러 메모리 사용량은 아닙니다. 프레임별 명령 풀이나 디스크립터 등 다른 자원도 추가될 수 있습니다.

슬롯을 늘리면 짧은 CPU 준비 지연을 GPU 작업 큐가 흡수할 수 있지만, 너무 앞서 준비한 프레임이 화면에 표시될 때까지 시간이 더 걸릴 수도 있습니다. GPU가 병목이면 슬롯을 늘리는 것으로 근본적인 GPU 처리량을 개선할 수 없습니다. 실제 표시 지연은 스왑체인 구성과 표시 모드도 영향을 줍니다.

Microsoft의 [Direct3D 12 펜스 기반 자원 관리](https://learn.microsoft.com/en-us/windows/win32/direct3d12/fence-based-resource-management)는 같은 수명 관리 문제를 더 유연한 링 버퍼(Ring Buffer)로 설명합니다. 슬롯 전체를 고정 크기로 복제하는 대신 업로드 메모리의 사용 범위를 GPU 완료 진행도에 맞춰 회수하는 방식입니다. 작은 고정 슬롯은 구현이 간단하고, 가변 할당이 많은 렌더러에서는 링 버퍼가 메모리 활용도를 높일 수 있지만 래핑, 정렬, 여유 공간 부족을 관리해야 합니다.

## 오늘 얻어갈 것

다음 프레임의 CPU 작업을 먼저 시작해도 됩니다. 다만 GPU가 아직 읽는 영역을 덮어쓰면 안 됩니다. 오늘의 예제에서는 두 슬롯을 번갈아 쓰고 해당 슬롯의 마지막 GPU 작업 완료를 확인하여, 세 프레임의 전체 처리 시간을 가상 모델에서 36ms에서 28ms로 줄였습니다.

실제 렌더러에서 프레임 번호, 슬롯 번호, 이미지 번호, CPU 준비 시작과 제출 시각, 펜스 대기 시간을 따로 기록해 보세요. GPU 타임라인과 비교하면 CPU가 자원을 기다리는 문제인지, GPU가 제출을 기다리는 문제인지 구별할 수 있습니다. 검증 레이어에서 명령 버퍼가 아직 사용 중인데 초기화되는 오류나 표시 세마포어의 잘못된 재사용 오류가 없는지도 확인하세요.

프레임 슬롯 수를 조절할 때에는 FPS뿐 아니라 CPU 대기 시간, GPU 유휴 구간, 임시 메모리 크기, 입력에서 표시까지의 지연을 함께 측정해야 합니다. 목표는 무조건 더 많은 프레임을 미리 만드는 것이 아니라 필요한 정도만 겹쳐 실행하면서 올바른 자원 수명을 유지하는 것입니다.

## 출처

- [Khronos Vulkan Tutorial — Frames in flight, SDK 1.4.341.1 문서](https://vulkan.lunarg.com/doc/view/1.4.341.1/windows/antora/tutorial/latest/03_Drawing_a_triangle/03_Drawing/03_Frames_in_flight.html), 프레임별 자원과 동시 진행 프레임 수.
- [Khronos Vulkan Reference — vkWaitForFences](https://docs.vulkan.org/refpages/latest/refpages/source/vkWaitForFences.html), Vulkan 1.0 API의 완료 대기 조건.
- [Khronos Vulkan Reference — vkResetFences](https://docs.vulkan.org/refpages/latest/refpages/source/vkResetFences.html), 펜스 초기화와 사용 조건.
- [Khronos Vulkan Guide — Swapchain Semaphore Reuse](https://docs.vulkan.org/guide/latest/swapchain_semaphore_reuse.html), 표시 대기 세마포어의 별도 수명 관리 및 SDK 1.4.313 진단.
- [Microsoft Learn — Fence-Based Resource Management](https://learn.microsoft.com/en-us/windows/win32/direct3d12/fence-based-resource-management), 업로드 힙의 링 버퍼 재사용.

공식 문서는 2026-12-03 확인했습니다.
