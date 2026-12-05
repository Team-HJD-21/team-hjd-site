# PNG는 작은데 왜 텍스처가 메모리에서 커질까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## 작은 파일이 큰 메모리를 차지합니다

모바일 게임의 1,024×1,024 캐릭터 텍스처가 PNG 파일에서는 몇백 KB에 불과하다고 해 보겠습니다. 그런데 게임을 실행하니 이 텍스처만 몇 MiB의 메모리를 차지합니다. 해상도를 유지하면서 메모리를 줄이고 싶다면 PNG를 한 번 더 압축하면 될까요?

디스크 파일 크기와 GPU가 텍스처를 읽을 때의 저장 형식은 서로 다른 문제입니다. 오늘은 같은 해상도의 RGBA 텍스처 한 장을 대상으로 ASTC 블록 크기를 바꾸면 메모리가 얼마나 달라지는지 계산해 보겠습니다. 예제에서 1 KiB는 1,024바이트, 1 MiB는 1,048,576바이트입니다. 수치는 실제 기기 측정값이 아닌 텍스처 데이터의 이론적인 크기입니다.

## GPU가 원하는 것은 임의 위치의 색상입니다

PNG는 파일 크기를 줄이는 무손실 이미지 포맷입니다. 하지만 셰이더가 UV 좌표로 텍스처 중간의 색을 요청할 때마다 PNG 전체를 해제하는 방식은 실시간 렌더링에 적합하지 않습니다. GPU에서 직접 샘플링할 수 있는 포맷은 원하는 위치의 데이터를 빠르게 찾을 수 있어야 합니다.

가장 단순한 형태인 RGBA32는 텍셀(Texel, 텍스처를 이루는 개별 화소) 하나를 R, G, B, A 각각 8비트로 표현합니다. 따라서 1,024×1,024 텍스처의 가장 큰 레벨만 계산하면 1,024 × 1,024 × 4 = 4,194,304바이트, 즉 4 MiB입니다. PNG에서 이 이미지가 얼마였는지는 이 계산에 들어가지 않습니다.

**블록 압축(Block Compression)**은 텍셀을 일정한 영역으로 묶고 각 영역을 고정된 크기의 데이터로 표현합니다. 특정 텍셀이 어느 블록에 속하는지 계산할 수 있고, 해당 블록을 해석하면 필요한 색을 복원할 수 있습니다. 실제 GPU 메모리 배치는 타일링이나 정렬을 사용할 수 있으므로 아래 계산은 선형 데이터의 개념적 크기입니다.

Arm과 AMD가 개발한 적응형 확장 가능 텍스처 압축(Adaptive Scalable Texture Compression, ASTC)은 2012년에 등장했습니다. [Arm의 포맷 설명](https://github.com/ARM-software/astc-encoder/blob/main/Docs/FormatOverview.md)과 [Khronos의 데이터 포맷 명세](https://github.com/KhronosGroup/DataFormat/blob/main/astc.txt)에 따르면 ASTC의 각 압축 블록은 128비트, 즉 16바이트로 고정됩니다. 대신 하나의 블록이 표현하는 텍셀 수를 텍스처마다 선택합니다.

![4×4와 6×6 블록이 모두 16바이트로 저장되는 비교도](assets/block-footprints.svg)

*직접 만든 개념도. ASTC의 블록 크기와 저장 크기를 비교합니다. 근거: [Arm ASTC Format Overview](https://github.com/ARM-software/astc-encoder/blob/main/Docs/FormatOverview.md).*

4×4는 16개의 텍셀을, 6×6은 36개의 텍셀을 같은 128비트에 담습니다. 블록이 커질수록 텍셀당 비트 수는 줄어듭니다. 각각 128/16 = 8비트, 128/36 ≈ 3.56비트입니다. 8×8은 2비트입니다. 다만 더 많은 색을 같은 비트 예산으로 표현해야 하므로 작은 무늬와 급격한 경계에서 손실이 커질 수 있습니다.

## 색상을 그대로 저장하지 않는 이유

ASTC는 손실 압축입니다. 압축 블록에는 원본 텍셀의 RGBA 값이 그대로 나열되지 않습니다. **색상 끝점(Color Endpoint)**은 색상 보간의 양 끝을 나타내고, **가중치(Weight)**는 그 사이에서 각 텍셀이 어느 쪽에 가까운지 표현합니다.

예를 들어 검은색과 흰색을 각각 0과 1이라는 끝점으로 놓고 가중치가 0, 1/3, 2/3, 1이라면 네 가지 회색을 복원할 수 있습니다. 이는 보간의 원리를 보여주는 가상 예제이며 실제 ASTC 비트 인코딩이나 정수 반올림 결과를 재현한 것은 아닙니다.

서로 다른 색이 갑자기 만나는 블록에서는 끝점 한 쌍만으로 충분하지 않을 수 있습니다. ASTC는 블록을 최대 네 개의 영역(Partition)으로 나누어 각각 다른 끝점 쌍을 사용하는 방식과, 낮은 해상도의 가중치 격자에서 값을 보간하는 방식 등을 제공합니다. 인코더는 블록마다 표현 방식을 탐색하지만 최종 출력은 여전히 16바이트입니다. 압축 품질 설정으로 더 오래 탐색하는 것과 블록 크기를 바꿔 저장량 자체를 변경하는 것은 구분해야 합니다.

## 1,024×1,024에서 정확한 저장량을 구해 봅니다

6×6 블록이라면 가로 방향에 1,024/6 ≈ 170.67개의 블록이 필요합니다. 일부만 채운 마지막 블록도 16바이트이므로 171개를 사용해야 합니다. 세로도 같은 방식입니다. 171 × 171 × 16 = 467,856바이트가 됩니다.

가로 W, 세로 H, 정사각형 블록의 한 변 B라면 한 레벨의 크기는 다음과 같습니다.

$$
S(W,H,B)=16\left\lceil\frac{W}{B}\right\rceil\left\lceil\frac{H}{B}\right\rceil
$$

게임에서 밉맵(Mipmap, 원본보다 작은 해상도의 텍스처 레벨)을 전부 사용한다면 1,024에서 시작해 512, 256, 128을 거쳐 1×1까지 각 레벨을 별도로 계산해야 합니다. 레벨마다 블록 개수를 올림합니다. 4×4보다 작은 ASTC 4×4 레벨도 최소 한 블록인 16바이트입니다.

| 형식 | 가장 큰 레벨 (바이트) | 전체 밉 체인 (바이트) | 전체 밉 체인 (MiB) |
| --- | ---: | ---: | ---: |
| RGBA32 | 4,194,304 | 5,592,404 | 5.333 |
| ASTC 4×4 | 1,048,576 | 1,398,128 | 1.333 |
| ASTC 6×6 | 467,856 | 626,288 | 0.597 |
| ASTC 8×8 | 262,144 | 349,568 | 0.333 |

![RGBA32 및 ASTC 세 가지 블록 크기의 전체 밉 체인 데이터 크기 비교](assets/mip-memory.svg)

*직접 만든 계산 도식. 1,024×1,024부터 1×1까지 모든 레벨을 합한 이론값입니다. 드라이버 할당, CPU 사본, 스트리밍 상태는 포함하지 않습니다.*

큰 레벨에 4/3을 곱하면 전체 밉 체인 크기를 대략 추정할 수 있지만, 블록의 올림과 작은 레벨의 최소 저장량 때문에 정확한 값은 달라집니다. 6×6을 사용하면 4×4 대비 전체 압축 데이터가 약 55.2% 감소합니다. 해상도는 그대로입니다. 대신 원본 색의 재현 오차는 달라질 수 있습니다.

## 코드로 밉 체인 예산을 계산하기

아래는 C++17로 작성한 실제 계산 코드입니다. 양의 가로·세로와 유효한 정사각형 ASTC 블록 크기를 입력한다는 전제입니다. 압축기나 디코더를 구현하는 코드는 아닙니다.

```cpp
#include <algorithm>
#include <cassert>
#include <cstdint>
#include <iostream>

std::uint64_t AstcBytes(unsigned w, unsigned h, unsigned b)
{
    std::uint64_t total = 0;
    for (;;) {
        const auto cols = (std::uint64_t(w) + b - 1) / b;
        const auto rows = (std::uint64_t(h) + b - 1) / b;
        total += cols * rows * 16;
        if (w == 1 && h == 1) return total;
        w = std::max(1u, w / 2);
        h = std::max(1u, h / 2);
    }
}
int main()
{
    assert(AstcBytes(1, 1, 6) == 16);
    assert(AstcBytes(1024, 1024, 4) == 1398128);
    assert(AstcBytes(1024, 1024, 6) == 626288);
    assert(AstcBytes(1024, 1024, 8) == 349568);
    std::cout << AstcBytes(1024, 1024, 6) << '\n';
}
```

출력은 다음과 같습니다.

```text
626288
```

각 레벨에서 블록 수를 올림한 후 다음 레벨의 크기를 절반으로 줄입니다. 한 축이 이미 1이라도 다른 축이 남아 있다면 계속 계산합니다. 이 예제는 정사각형 블록과 2D 텍스처 한 장만 대상으로 하므로 큐브맵, 텍스처 배열, 부분 밉 체인, GPU 할당 정렬 등은 별도로 다뤄야 합니다.

## Unity에서는 무엇을 선택할까요?

Unity 6.0(6000.0)의 [GPU 텍스처 포맷 표](https://docs.unity.com/en-us/engine/6000.0/manual/materials-and-shaders/textures/textures-getting-started/texture-compression-formats/texture-formats-reference)는 ASTC의 블록 크기에 따른 비트레이트를 제공합니다. Texture Importer의 대상 플랫폼별 설정에서 지원되는 포맷을 지정합니다. 예를 들어 모바일 캐릭터의 표면에는 ASTC 6×6을 시작점으로 검토하고, 색 경계가 민감한 UI나 노멀 맵은 4×4와 실제 화면을 비교해 보는 식입니다. 모든 텍스처에 같은 블록 크기를 지정할 필요는 없습니다.

[플랫폼별 포맷 선택 문서](https://docs.unity.com/en-us/engine/6000.0/manual/materials-and-shaders/textures/textures-getting-started/texture-compression-formats/texture-choose-format-by-platform)는 ASTC를 지원하지 않는 구형 Android 기기에서 LDR 텍스처가 RGBA32로 풀릴 수 있음을 설명합니다. 저장량을 아꼈다고 생각했는데 실제 실행에서 오히려 메모리가 커질 수 있는 이유입니다.

아래 C# 코드는 Unity 6.0의 실제 API로 기기의 지원 여부를 확인하는 방법입니다. 실행 환경이 해당 포맷을 지원하는지를 검사할 뿐, 기존 텍스처의 포맷을 변경하거나 메모리 측정을 대신하지는 않습니다.

```csharp
using UnityEngine;

public class TextureSupportCheck : MonoBehaviour
{
    void Start()
    {
        Debug.Log(SystemInfo.SupportsTextureFormat(
            TextureFormat.ASTC_6x6));
    }
}
```

지원 여부뿐 아니라 실제 타깃 기기에서 텍스처를 로드했을 때의 메모리와 화면 품질을 비교해야 합니다. 같은 해상도와 밉 조건으로 플랫폼별 빌드를 만들고, Unity Profiler의 Memory 항목이나 메모리 스냅샷에서 텍스처 크기 및 CPU 사본 여부를 살펴보세요. 텍스처 스트리밍으로 일부 밉만 상주하는 상태와 전체 밉이 상주하는 상태도 분리합니다. 실제 GPU 할당량은 드라이버와 플랫폼에 따라 위 표와 차이가 날 수 있습니다.

압축 데이터가 작아지면 메모리 대역폭 절약의 가능성도 생기지만, 표의 55.2% 감소가 프레임 시간 55.2% 감소를 의미하지는 않습니다. 샘플링 빈도, 캐시, 셰이더 작업량과 하드웨어 디코딩 특성이 함께 작용합니다. 성능은 타깃 기기에서 별도로 측정해야 합니다.

## 오늘 얻어갈 것

PNG 파일이 작아도 GPU가 읽는 형식이 RGBA32라면 텍셀당 4바이트가 필요합니다. ASTC는 고정된 16바이트에 몇 개의 텍셀을 표현할지 선택해 화질과 메모리의 손익을 조정합니다. 정확한 예산은 블록의 올림과 모든 밉 레벨을 합산해 구해야 합니다.

실제 프로젝트에서는 먼저 플랫폼별 Texture Importer 설정과 `SystemInfo.SupportsTextureFormat`을 확인하고, 타깃 기기에서 메모리 스냅샷과 화면 품질을 비교해 보세요. 해상도를 낮추기 전에 블록 크기를 조절할 여지가 있는지, 지원하지 않는 포맷이 런타임에 풀리고 있지는 않은지 확인하는 것만으로도 문제의 원인을 더 정확히 찾을 수 있습니다.

## 출처

- [Arm — ASTC Format Overview](https://github.com/ARM-software/astc-encoder/blob/main/Docs/FormatOverview.md), 블록 크기와 색상 끝점, 가중치, 영역 분할.
- [Khronos — Data Format Specification: ASTC](https://github.com/KhronosGroup/DataFormat/blob/main/astc.txt), 고정 128비트 블록과 텍셀 디코딩.
- [NVIDIA — Using ASTC Texture Compression for Game Assets](https://developer.nvidia.com/astc-texture-compression-for-game-assets), 2012년 등장 배경과 블록별 비트레이트.
- [Unity 6.0 — GPU texture formats reference](https://docs.unity.com/en-us/engine/6000.0/manual/materials-and-shaders/textures/textures-getting-started/texture-compression-formats/texture-formats-reference), 포맷별 비트레이트.
- [Unity 6.0 — Choose a GPU texture format by platform](https://docs.unity.com/en-us/engine/6000.0/manual/materials-and-shaders/textures/textures-getting-started/texture-compression-formats/texture-choose-format-by-platform), 기기 지원과 비압축 대체 형식.
- [Unity 6.0 — SystemInfo.SupportsTextureFormat](https://docs.unity.cn/6000.0/Documentation/ScriptReference/SystemInfo.SupportsTextureFormat.html), 기기의 지원 여부 검사.

공식 자료는 2026-12-05 확인했습니다.
