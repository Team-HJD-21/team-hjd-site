# 카메라가 조금 흔들렸는데 왜 메시가 계속 바뀔까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## 경계에 서 있는 나무

3D 게임에서 카메라가 나무로부터 약 10m 떨어진 위치에 있습니다. 카메라 흔들림 때문에 거리가 10.2m, 9.8m, 10.4m로 바뀔 때마다 나무의 실루엣이 번갈아 달라집니다. 멀리 있는 모델을 단순하게 그려 성능을 아끼려고 했는데, 왜 경계에서 오히려 화면이 산만해질까요?

세부 수준(Level of Detail, LOD)은 화면에서 중요도가 낮은 물체를 더 단순한 표현으로 대체하는 기법입니다. 가까이서는 정점이 많은 메시를, 멀리서는 단순한 메시를 선택하는 것이 대표적입니다. 그런데 메시 선택의 기준을 하나의 거리로만 정하면 그 경계를 넘을 때마다 표현이 교체됩니다. 오늘은 모델의 상세도를 결정할 때 이전 선택을 기억하는 방법을 살펴보겠습니다.

## 하나의 경계를 두 개로 나누기

가까운 메시를 Near, 먼 메시를 Far라고 하겠습니다. 거리 10m 이상이면 Far를 선택하고, 그렇지 않으면 Near를 선택하는 규칙부터 생각해 봅시다. 카메라 거리가 경계 근처에서 흔들릴 때 이 규칙은 이전 프레임의 선택을 고려하지 않습니다.

이력 현상(Hysteresis)은 현재 입력이 같더라도 이전 상태에 따라 출력이 달라지는 특성입니다. LOD 선택에서는 가까운 메시에서 먼 메시로 바꿀 기준과 그 반대 방향의 기준을 따로 둡니다. 예를 들어 Near에서 Far로 바꾸는 조건은 11m 이상, Far에서 Near로 돌아오는 조건은 9m 이하로 정합니다.

![9m와 11m 두 경계 사이에서는 현재 LOD를 유지하며, 11m 이상에서 Near가 Far로, 9m 이하에서 Far가 Near로 전환되는 상태도.](assets/lod-band.svg)

*직접 만든 개념도입니다. 9m와 11m는 이 글의 가상 거리 기준이며 특정 엔진의 내부 상수나 측정값이 아닙니다.*

이때 10m라는 같은 거리에서도 이전 상태가 Near라면 Near를, Far라면 Far를 유지합니다. 두 경계 사이의 구간은 전환을 억제하는 역할을 합니다. 경계를 벗어나면 다시 즉시 전환하므로 일정 시간 동안 기다리는 타이머와는 다릅니다.

카메라가 다음과 같이 이동한다고 가정해 보겠습니다. 처음 선택은 두 방식 모두 Near입니다.

| 거리 (m) | 단일 경계 10m | 이력 경계 9m / 11m |
|---:|---|---|
| 8.0 | Near | Near |
| 10.2 | Far | Near |
| 9.8 | Near | Near |
| 10.4 | Far | Near |
| 9.9 | Near | Near |
| 11.2 | Far | Far |
| 10.1 | Far | Far |
| 9.7 | Near | Far |
| 8.8 | Near | Near |

단일 경계는 6회, 이력 경계는 2회 전환합니다. 여기서는 동일한 입력 배열에서 상태가 달라진 횟수만 계산했습니다. 전환 횟수가 줄어든 비율을 프레임 시간의 개선율로 해석하면 안 됩니다. 메시가 이미 메모리에 있는지, 어떤 렌더링 비용이 지배적인지에 따라 실제 결과는 다릅니다.

## C++17에서 이전 상태를 기억하기

다음 코드는 실제 C++17 참조 구현입니다. 유효하고 음수가 아닌 거리 입력을 전제로 하며, 물체 하나와 카메라 하나에 대한 선택만 다룹니다. Near와 Far는 각각 준비된 메시를 가리키는 논리적 상태입니다.

```cpp
#include <array>
#include <cassert>

enum class Lod { Near, Far };

Lod choose(float d, Lod previous) {
    if (previous == Lod::Near && d >= 11.0f)
        return Lod::Far;
    if (previous == Lod::Far && d <= 9.0f)
        return Lod::Near;
    return previous;
}

int main() {
    const std::array<float, 9> distances{
        8, 10.2f, 9.8f, 10.4f, 9.9f,
        11.2f, 10.1f, 9.7f, 8.8f
    };
    Lod single = Lod::Near, stable = Lod::Near;
    int a = 0, b = 0;

    for (float d : distances) {
        Lod next = d >= 10.0f ? Lod::Far : Lod::Near;
        a += next != single;
        single = next;

        next = choose(d, stable);
        b += next != stable;
        stable = next;
    }

    assert(a == 6 && b == 2);
    assert(choose(11, Lod::Near) == Lod::Far);
    assert(choose(9, Lod::Far) == Lod::Near);
    assert(choose(10, Lod::Near) == Lod::Near);
    assert(choose(10, Lod::Far) == Lod::Far);
}
```

핵심은 매번 거리에서 상태를 처음부터 계산하지 않고, `choose`에 마지막 선택을 전달한다는 점입니다. 실제 렌더러에서는 결과가 달라졌을 때만 메시 교체를 요청하면 됩니다. 최초 상태를 결정할 때는 단일 경계를 사용하거나 화면에 보이는 크기에 따라 초기화할 수 있습니다. 카메라 순간 이동이나 오브젝트 풀에서 다시 활성화할 때는 이전 상태를 계속 재사용할지 초기화할지 명시해야 합니다.

세 개 이상의 LOD를 사용한다면 각 인접 단계마다 진입과 이탈 경계를 정합니다. 카메라가 순간 이동해 여러 구간을 건너뛸 경우 한 프레임에 한 단계만 이동하도록 제한할지, 조건을 만족하는 단계까지 한 번에 이동할지도 결정해야 합니다. 여러 카메라에 독립적인 상세도를 제공하려는 렌더러라면 상태 역시 뷰별로 구분하는 것이 중요합니다.

## 거리 대신 화면 크기를 사용하면

거리만으로는 1m 높이의 상자와 20m 높이의 건물이 같은 중요도를 갖는 문제가 생깁니다. 원근 투영(Perspective Projection)에서는 물체 크기와 시야각에 따라 같은 거리에서도 화면에 차지하는 크기가 달라집니다.

카메라 정면에 수직으로 놓인 높이 H의 평면이 카메라 앞쪽 깊이 z에 있고, 화면 높이가 P 픽셀, 수직 시야각이 F라고 합시다. 이 단순한 원근 카메라 모형의 투영 높이 h는 다음과 같습니다.

$$
h = \frac{PH}{2z\tan(F/2)}
$$

화면 높이 1080픽셀, 수직 시야각 60도, 물체 높이 2m, 깊이 10m를 대입하면 약 187픽셀입니다. 같은 깊이에서 높이가 4m이면 약 374픽셀입니다. 실제 메시의 화면 경계나 엔진별 Screen Size 정의와는 다른 교육용 계산입니다.

화면 크기로 LOD를 결정할 경우 먼 쪽으로 갈수록 입력값이 작아지므로 거리와 부등호 방향이 반대가 됩니다. 예를 들어 180픽셀 이하에서 단순 모델로 이동하고 200픽셀 이상에서 상세 모델로 복귀하도록 정할 수 있습니다. 이때도 이전 상태를 기억하는 원리는 같습니다.

## Godot와 Unreal에서는 무엇을 설정할까요?

[Godot 4.5의 Visibility ranges 문서](https://docs.godotengine.org/en/4.5/tutorials/3d/visibility_ranges.html)는 수동 거리 기반 LOD 구성 방법을 보여줍니다. `GeometryInstance3D`의 Visibility Range에서 가까운 모델의 End, 먼 모델의 Begin을 각각 10으로 놓고 대응하는 Margin을 1로 설정하는 예제가 있습니다. Fade Mode를 Disabled로 두면 Margin이 이력 현상에 사용됩니다. 이 기능은 자동 메시 LOD와 별개이므로 서로 혼동하지 않습니다. 실제 엔진에서 거리를 계산하는 기준은 인스턴스 AABB 중심이며 위 C++ 모델의 경계 비교 구현을 그대로 사용한다는 뜻은 아닙니다.

Fade Mode가 Self 또는 Dependencies이면 Margin이 알파 페이드 구간에 사용됩니다. 페이드는 한 번의 전환에서 실루엣이 갑자기 바뀌는 현상을 완화하는 방법이고, 이력 현상은 경계 부근의 반복 전환을 억제하는 방법입니다. 두 목적은 다르며 반투명 렌더링에는 추가 비용이 발생할 수 있습니다.

[Unreal Engine 5.9의 Skeletal Mesh LOD 문서](https://dev.epicgames.com/documentation/unreal-engine/skeletal-mesh-lods-in-unreal-engine?lang=en-US)는 LOD Hysteresis를 복잡한 모델에서 단순한 모델로 이동할 때 적용하여 경계의 깜빡임을 억제하는 설정으로 설명합니다. 엔진의 Screen Size 기반 설정이 이 글의 대칭적인 거리 구간과 동일하다고 가정해서는 안 됩니다. 대상 플랫폼과 모델별로 전환 지점을 확인해야 합니다.

## 전환을 줄였는데 비용이 늘 수도 있습니다

구간을 넓히면 상세 메시가 먼 거리까지 유지될 수 있고, 반대로 단순 메시가 가까운 거리까지 남을 수 있습니다. 높은 상세도를 오래 유지하면 GPU 비용이 증가할 수 있으며 너무 낮은 상세도를 오래 유지하면 시각 품질이 나빠집니다. 구간 폭은 카메라 움직임, 해상도, 물체의 실루엣 차이를 바탕으로 선택합니다.

실제 프로젝트에서는 같은 카메라 이동 경로를 기록하고 단일 경계와 이력 경계를 비교해 보세요. 프레임마다 선택된 LOD 번호와 전환 횟수를 기록하고, 각 LOD의 삼각형 수, CPU 렌더링 제출 시간, GPU 프레임 시간을 별도로 측정합니다. 메시 스트리밍을 사용하는 경우에는 요청 횟수와 완료 시점도 함께 확인합니다. 전환이 줄어들어도 상세 모델 체류 시간이 길어져 전체 처리량이 증가할 수 있기 때문입니다.

## 오늘 얻어갈 것

카메라가 경계 주변에서 흔들릴 때 메시가 반복해서 바뀌는 이유는 현재 거리만으로 LOD를 결정하기 때문입니다. 서로 다른 진입·이탈 기준과 이전 상태를 사용하면 작은 거리 변화에 불필요하게 반응하지 않도록 만들 수 있습니다.

코드에서는 이전 LOD 상태가 어느 오브젝트와 뷰에 속하는지 확인하고, 엔진에서는 실제 거리 또는 화면 크기 기준과 Margin 또는 Hysteresis 설정을 구분해 보세요. 프로파일러에서는 전환 횟수와 상세 모델에 머문 시간, 렌더링 비용을 따로 비교합니다. 목표는 전환을 무조건 없애는 것이 아니라 품질과 성능을 유지하면서 반복 전환을 줄이는 것입니다.

## 출처

- [Godot Engine 4.5 — Visibility ranges (HLOD)](https://docs.godotengine.org/en/4.5/tutorials/3d/visibility_ranges.html): 거리 기반 수동 LOD, Margin과 Fade Mode.
- [Godot Engine 4.5 — Optimizing 3D performance](https://docs.godotengine.org/en/4.5/tutorials/performance/optimizing_3d_performance.html): 자동 메시 LOD와 수동 가시 거리의 구분.
- [Epic Games, Unreal Engine 5.9 — Skeletal Mesh LODs](https://dev.epicgames.com/documentation/unreal-engine/skeletal-mesh-lods-in-unreal-engine?lang=en-US): LOD Hysteresis 설정과 전환 방향.
- [Epic Games, Unreal Engine 5.9 — FSkeletalMeshLODGroupSettings](https://dev.epicgames.com/documentation/unreal-engine/API/Runtime/Engine/FSkeletalMeshLODGroupSettings): ScreenSize와 LODHysteresis 필드.

2026년 12월 28일에 확인한 공식 문서를 근거로 작성했습니다. 도식, 수치 모형 및 C++ 예제는 이 글을 위해 별도로 구성했습니다.
