# 모델을 가로로 늘렸는데 왜 빛의 방향까지 틀어질까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## 똑같은 셰이더인데 스케일을 바꾸면 조명이 달라집니다

경사진 면이 있는 바위 모델을 만들었습니다. 월드의 Y축 방향에서 빛이 들어오도록 설정하고, 바위의 X축 스케일만 두 배로 늘렸습니다. 표면의 경사가 완만해졌으니 위쪽을 더 향하게 되고, 빛도 더 많이 받아야 할 것 같습니다. 그런데 직접 작성한 셰이더에서는 오히려 어두워집니다.

물체의 모양이 바뀌면 빛을 받는 정도도 실제로 달라질 수 있습니다. 문제는 그 변화가 기하학적으로 올바른가입니다. 정점의 위치에 사용하는 행렬을 법선에도 그대로 사용했다면, 정규화까지 했는데도 틀린 방향을 바라볼 수 있습니다. 오늘은 한 면의 작은 수치 예제로 그 이유를 따라가 보겠습니다.

## 방향 벡터와 법선은 같은 역할을 하지 않습니다

**법선(Normal)**은 표면에 수직인 방향을 나타냅니다. 반면 **접선(Tangent)**은 표면을 따라가는 방향입니다. 두 벡터가 수직이라면 내적(Dot Product)은 0입니다. 3차원 면의 경우 독립적인 두 접선 모두에 대해 이 관계가 유지되어야 합니다.

우선 XY 평면에서 관찰한 단면을 생각해 보겠습니다. Z축 방향으로 뻗은 평평한 면의 접선 t와 법선 n을 다음과 같이 둡니다. 계산을 쉽게 하기 위해 아직 길이를 1로 만들지는 않았습니다.

- t = (1, 1, 0)
- n = (-1, 1, 0)

내적은 -1 + 1 = 0입니다. 이제 X축만 두 배로 만드는 **비균일 스케일(Non-uniform Scale)**을 적용합니다. 열벡터 기준으로 선형 변환 행렬 M은 다음과 같습니다.

$$
M = \begin{pmatrix}2&0&0\\0&1&0\\0&0&1\end{pmatrix}
$$

물체의 위치는 회전·스케일과 이동을 함께 적용합니다. 그러나 접선은 두 점의 차이이므로 같은 이동량은 서로 상쇄됩니다. 따라서 이 예제의 새 접선은 Mt = (2, 1, 0)입니다.

법선에도 M을 그대로 곱하면 (-2, 1, 0)이 됩니다. 새 접선과 내적하면 -4 + 1 = -3입니다. 더 이상 수직이 아닙니다. 두 벡터를 정규화하더라도 내적의 부호와 0이 아닌 성질은 그대로 남습니다. 길이를 고치는 것과 방향을 고치는 것은 별개의 일이기 때문입니다.

## 왜 역행렬에 전치까지 필요할까요?

우리가 원하는 것은 변환한 접선 t'와 새로운 법선 n'의 내적이 여전히 0인 것입니다. 행렬 N이 법선을 변환한다고 가정해 보겠습니다.

$$
t^{\prime}=Mt,\qquad n^{\prime}=Nn
$$

열벡터의 내적을 행렬식으로 쓰면 다음 관계가 됩니다.

$$
(n^{\prime})^Tt^{\prime}=n^TN^TMt
$$

여기서 위 첨자 T는 행과 열을 바꾸는 **전치(Transpose)**를 뜻합니다. 원래 내적 nᵀt를 그대로 유지하려면 NᵀM이 단위행렬 I가 되도록 선택하면 됩니다. M이 가역이라는 조건에서 이를 풀면 다음과 같습니다.

$$
N=(M^{-1})^T
$$

이 행렬을 **법선 행렬(Normal Matrix)**이라고 부르겠습니다. 역행렬(Inverse Matrix)은 변환을 되돌리는 행렬입니다. 여기에 전치를 적용하면 법선과 접선 사이의 수직 조건을 보존하는 변환을 얻습니다. 렌더러 저자들의 [Physically Based Rendering 4판(2023), 3.10.3절](https://www.pbr-book.org/4ed/Geometry_and_Transformations/Applying_Transformations)에서도 같은 직교 조건으로 이를 유도하고, 역행렬을 저장해 재사용하는 구현을 보여줍니다.

우리 예제에서 M의 역전치는 대각 원소가 (0.5, 1, 1)인 행렬입니다. 따라서 법선은 (-0.5, 1, 0)이 되고 새 접선과의 내적은 -1 + 1 = 0입니다.

![원래 표면의 접선과 법선, X축 두 배 확대 뒤 일반 변환한 법선과 역전치한 법선의 방향 비교](assets/normal-transform.svg)

*직접 제작한 개념도입니다. 세 패널은 동일한 좌표 축 방향과 단위 벡터 표시 길이를 사용합니다. 확대 후 잘못된 법선은 표면에 수직이 아니며, 역전치 법선은 수직 관계를 유지합니다.*

## 조명 값으로 차이를 확인합니다

표면에서 광원을 향하는 단위 벡터 L = (0, 1, 0)을 사용하겠습니다. 확산 조명(Diffuse Lighting)의 가장 단순한 램버트 항은 단위 법선과 광원 방향의 내적을 0 이상으로 제한한 값입니다. 실제 PBR의 최종 색이 아니라 이 항만 비교합니다.

$$
d=\max(0,\widehat{n}\cdot L)
$$

| 상태 | 정규화 전 법선 | 정규화 전 접선과의 내적 | 램버트 항 |
| --- | --- | ---: | ---: |
| 원래 면 | (-1, 1, 0) | 0 | 0.7071 |
| X축 확대, 일반 변환 | (-2, 1, 0) | -3 | 0.4472 |
| X축 확대, 역전치 변환 | (-0.5, 1, 0) | 0 | 0.8944 |

빛이 위쪽에 있고 표면이 더 완만해졌으므로 법선이 위쪽으로 가까워져야 합니다. 역전치한 결과는 이 예상과 일치합니다. 일반 변환을 적용하면 정반대입니다.

아래는 같은 계산을 재현하는 실제 Python 3 코드입니다. 역전치의 일반 행렬 구현이 아니라 이번 대각 스케일 예제를 계산하는 독립적인 참조 코드입니다.

```python
from math import sqrt, isclose

def dot(a, b):
    return sum(x * y for x, y in zip(a, b))

def normalize(v):
    length = sqrt(dot(v, v))
    return tuple(x / length for x in v)

t = (1, 1, 0)
n = (-1, 1, 0)
scale = (2, 1, 1)
light = (0, 1, 0)

t_world = tuple(x * s for x, s in zip(t, scale))
wrong = tuple(x * s for x, s in zip(n, scale))
right = tuple(x / s for x, s in zip(n, scale))

assert dot(n, t) == 0
assert dot(wrong, t_world) == -3
assert isclose(dot(right, t_world), 0.0, abs_tol=1e-12)

for normal in (n, wrong, right):
    print(f"{max(0, dot(normalize(normal), light)):.4f}")
```

예상 출력은 순서대로 0.7071, 0.4472, 0.8944입니다. 이는 수식의 계산 결과이며 GPU에서 측정한 밝기나 실제 화면 색상은 아닙니다.

## Unity에서는 이미 역행렬을 가지고 있습니다

Unity 6.0 URP의 셰이더에서는 오브젝트 공간의 법선을 월드 공간으로 변환할 때 `TransformObjectToWorldNormal`을 사용할 수 있습니다. 공식 SRP 공개 소스의 [SpaceTransforms.hlsl](https://github.com/Unity-Technologies/Graphics/blob/master/Packages/com.unity.render-pipelines.core/ShaderLibrary/SpaceTransforms.hlsl)에서 확인할 수 있습니다.

다음은 URP의 정점 함수 안에서 사용할 실제 HLSL 코드 조각입니다. 완성된 ShaderLab 셰이더 전체가 아니라 필요한 변환 부분입니다.

```hlsl
#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

float3 GetSurfaceNormalWS(float3 normalOS)
{
    return TransformObjectToWorldNormal(normalOS);
}
```

여기서 OS는 Object Space, WS는 World Space입니다. 공개 소스의 일반 경로는 월드에서 오브젝트로 돌아가는 역행렬을 사용하되, 법선을 곱셈의 왼쪽 인수로 전달합니다. HLSL의 `mul(v, A)`는 v를 행벡터로 취급하므로 열벡터 기준의 역전치 곱셈과 같은 성분을 얻습니다. 굳이 정점마다 역행렬을 새로 계산하거나 전치 행렬을 별도로 만들 필요가 없습니다.

반면 일반 방향 변환 함수 `TransformObjectToWorldDir`는 오브젝트에서 월드로 가는 행렬을 사용합니다. 두 함수가 길이를 정규화한다고 해서 서로 대체할 수 있는 것은 아닙니다. SRP 소스에는 `UNITY_ASSUME_UNIFORM_SCALING`을 전제로 방향 변환을 재사용하는 분기도 있으므로, 비균일 스케일이 있는 인스턴스에 그 가정을 적용하지 않도록 주의해야 합니다.

픽셀 셰이더에서 정점 사이의 법선을 보간하면 길이가 다시 1이 아닐 수 있습니다. 조명 계산 전에 해당 법선을 정규화하고 광원 방향과 같은 좌표계에 있는지도 확인해 주세요. 노멀 맵을 쓴다면 접선 공간에서 월드 공간으로 가는 기저와 미러 스케일의 부호 역시 별도의 검토 대상입니다.

## 언제 단순한 변환으로 충분할까요?

순수 회전의 역행렬은 전치 행렬과 같습니다. 그러므로 회전 행렬의 역전치는 회전 행렬 자신입니다. 모든 축에 같은 크기의 양의 스케일을 적용한 경우에도, 일반 변환과 역전치 변환은 정규화하면 같은 법선 방향을 얻습니다. 하지만 축마다 스케일이 다르거나 계층 변환에 전단(Shear)이 포함되면 이 지름길은 일반적으로 성립하지 않습니다.

어떤 축의 스케일이 0이면 역행렬이 존재하지 않습니다. 매우 작은 스케일에서도 수치 오차가 커질 수 있으므로, 단순히 역행렬을 구한 뒤 정규화한다고 모든 퇴화된 표면이 복구되지는 않습니다. 반사 변환이 있는 경우 삼각형 감김 순서와 접선 기저의 방향도 확인해야 합니다.

커스텀 엔진이라면 오브젝트 변환이 바뀔 때 법선 행렬을 계산하거나 이미 저장한 역변환을 재사용하는 방법을 고려할 수 있습니다. 정점마다 행렬 역산을 반복하는 것보다 합리적인 출발점입니다. 다만 실제 비용은 인스턴스 데이터 배치, 셰이더 컴파일 결과, 정점 수에 따라 달라지므로 고정된 성능 향상률을 가정해서는 안 됩니다.

## 오늘 얻어갈 것

모델을 가로로 늘렸을 때 빛의 방향 자체가 바뀐 것이 아니라, 위치에 쓰던 행렬을 법선에 그대로 적용하면서 표면과의 수직 관계가 깨졌을 수 있습니다. 법선은 표면 방향과 직교해야 한다는 조건을 먼저 세우면 역전치 행렬이 필요한 이유가 자연스럽게 드러납니다.

커스텀 셰이더를 확인할 때는 경사진 면에 (2, 1, 1) 스케일과 (1, 1, 1) 스케일을 번갈아 적용하고, 월드 법선을 RGB로 시각화하거나 고정 광원에서 내적을 비교해 보세요. Unity의 Frame Debugger에서는 실제 사용 중인 셰이더 패스와 변형을 확인하고, GPU 캡처에서는 법선 변환에 사용되는 행렬을 확인할 수 있습니다. 먼저 수직 조건을 확인한 뒤 조명 모델의 복잡한 부분을 의심하면 원인을 좁히기 훨씬 쉽습니다.

## 출처

- [Matt Pharr, Wenzel Jakob, Greg Humphreys — Physically Based Rendering, 4판, Applying Transformations](https://www.pbr-book.org/4ed/Geometry_and_Transformations/Applying_Transformations), 2023년, 3.10.3절의 법선 변환 유도 및 역행렬 재사용.
- [Unity Graphics — SpaceTransforms.hlsl](https://github.com/Unity-Technologies/Graphics/blob/master/Packages/com.unity.render-pipelines.core/ShaderLibrary/SpaceTransforms.hlsl), SRP 공개 소스의 법선 및 방향 변환 경로.
- [Unity 6.0 — Shader methods in URP](https://docs.unity.com/en-us/engine/6000.0/manual/materials-and-shaders/shaders/writing-custom-shaders-urp/use-built-in-shader-methods), 셰이더 라이브러리 사용법.
- [Unity 6.0 — Use lighting in a custom URP shader](https://docs.unity.com/en-us/engine/6000.0/manual/materials-and-shaders/shaders/writing-custom-shaders-urp/use-built-in-shader-methods/lighting), 확산 조명과 광원 방향 사용 예제.

자료는 2026-12-07 확인했습니다. SRP 공개 소스는 확인 당시 master 기준이며 프로젝트의 실제 패키지 버전에 따라 구현이 다를 수 있습니다. HLSL 코드 조각은 Unity 에디터에서 실행한 결과가 아닙니다.
