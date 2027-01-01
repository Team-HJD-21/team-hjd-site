# 부모의 크기만 늘렸는데 왜 자식의 직각이 무너질까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## 회전하는 포탑의 모양이 달라졌습니다

2D 게임에서 포탑을 부모 오브젝트의 자식으로 배치했습니다. 포탑의 로컬 회전은 45도, 스케일은 (1, 1)입니다. 부모의 가로 크기만 두 배로 늘렸더니 포탑의 네 모서리가 직각이 아닌 평행사변형이 됐습니다. 자식의 스케일을 건드리지 않았는데 왜 모양이 틀어질까요?

부모와 자식의 변환은 독립적으로 적용되는 값이 아니라 순서가 있는 행렬 곱입니다. 특히 축마다 다른 비율로 크기를 바꾸는 비균일 스케일(Non-uniform Scale)은 그 전에 회전된 축의 방향도 바꿉니다.

## 행렬의 열을 따라가 보겠습니다

기저(Basis)는 좌표계의 각 축이 가리키는 방향과 길이를 나타내는 벡터들의 집합입니다. 2D 변환에서는 두 열벡터로 기저를 표현할 수 있습니다. 이동은 이번 예제의 각도에 영향을 주지 않으므로 원점을 고정하고 선형 변환만 살펴보겠습니다. 열벡터와 오른손 수학 좌표계의 XY 평면을 사용합니다.

자식의 회전 행렬을 $R$, 부모의 스케일 행렬을 $S$라고 하면 로컬 점 $p$의 월드 위치는 $SRp$입니다. 부모가 회전하지 않고 자식이 45도 회전한 경우, $c=1/\sqrt{2}$로 두면 다음과 같습니다.

$$
R=\begin{pmatrix}c&-c\\c&c\end{pmatrix},\qquad
S=\begin{pmatrix}2&0\\0&1\end{pmatrix}
$$

$$
SR=\begin{pmatrix}2c&-2c\\c&c\end{pmatrix}
$$

자식의 X축은 $(2c,c)$, Y축은 $(-2c,c)$가 됩니다. 두 축의 내적(Dot Product)은 서로 얼마나 같은 방향을 향하는지 나타내며, 0이 아닌 길이를 가진 두 벡터의 내적이 0이면 직교합니다.

$$
(2c)(-2c)+c^2=-3c^2=-1.5
$$

두 축의 길이는 모두 $\sqrt{2.5}$입니다. 각도는 내적을 두 길이의 곱으로 나눈 뒤 역코사인을 취하면 약 126.87도입니다. 원래 직각이던 모서리가 더 이상 직각이 아닙니다. 이처럼 축 사이의 각도가 달라지는 변형을 여기서는 전단 변형(Shear)이라고 부릅니다.

![45도 회전된 정사각형의 두 기저 축과 부모 X축 스케일을 두 배로 적용한 평행사변형의 두 축 비교](assets/hierarchy-shear.svg)

*직접 만든 개념도입니다. 동일한 45도 로컬 회전에 부모 스케일 (1, 1)과 (2, 1)을 각각 적용한 수학적 모형입니다. 월드 X축은 오른쪽, Y축은 위쪽입니다.*

| 부모 스케일 | X축과 Y축의 내적 | 축 사이 각도 |
|---|---:|---:|
| (1, 1) | 0 | 90도 |
| (2, 1) | -1.5 | 약 126.87도 |

순서를 바꿔 $RS$를 계산하면 두 열은 $(2c,2c)$와 $(-c,c)$입니다. 내적은 0입니다. 먼저 자기 축을 늘리고 그 뒤 전체를 회전시키면 직각이 유지됩니다. 따라서 부모의 가로 스케일을 바꾸는 것과 자식의 로컬 X 스케일을 바꾸는 것은 같은 연산이 아닙니다.

## 월드 스케일 벡터만으로 복원할 수 있을까요?

일반적인 이동·회전·스케일(Translation, Rotation, Scale, TRS) 표현에서 선형 부분은 회전 행렬과 대각 스케일 행렬의 곱입니다. 회전 행렬의 열들은 서로 직교하며, 각 열에 다른 길이를 곱해도 내적은 여전히 0입니다.

위 예제의 월드 행렬은 두 축의 길이를 모두 약 1.581로 계산할 수 있지만 그 두 숫자로는 126.87도의 각도를 보존하지 못합니다. 회전 하나와 축별 스케일만으로 해당 행렬을 정확히 복원할 수 없습니다. 이 때문에 부모를 분리하거나 새 부모로 옮기면서 월드 모양 전체를 유지하려 할 때 제약이 생깁니다.

일반적인 아핀 변환(Affine Transform)은 이러한 선형 변환과 이동을 함께 표현하는 방식입니다. 열벡터를 사용하는 계층에서 부모의 월드 행렬을 $P$, 자식의 로컬 행렬을 $L$이라고 하면 자식의 월드 행렬 $W$는 다음 관계를 만족합니다.

$$
W=PL,\qquad L=P^{-1}W
$$

두 번째 식은 새 부모의 역행렬이 존재할 때 월드 행렬을 보존하는 로컬 행렬을 구하는 방법입니다. 단, 엔진이 로컬 행렬을 TRS로만 저장한다면 계산된 행렬에 전단 성분이 있을 때 그대로 저장할 수 없습니다. 0인 스케일 축처럼 역행렬이 존재하지 않는 경우도 따로 처리해야 합니다.

[Godot 4.5의 Transform2D](https://docs.godotengine.org/en/4.5/classes/class_transform2d.html)는 두 기저 열과 원점을 보관하고 전단을 표현할 수 있습니다. 공식 문서의 `affine_inverse()`는 역행렬이 존재하는 비균일 기저도 지원합니다. 반면 `inverse()`는 직교 정규 기저를 전제로 합니다. 단순히 행렬을 전치하는 연산으로 비균일 스케일이나 전단까지 되돌릴 수는 없습니다.

## Unity에서 직접 확인하는 방법

Unity 6.0의 [Transform 매뉴얼](https://docs.unity3d.com/kr/6000.0/Manual/class-Transform.html)은 비균일 스케일의 부모 아래에서 회전된 자식이 왜곡될 수 있으며, 일부 콜라이더가 렌더링된 모양과 일치하지 않을 수 있다고 설명합니다. [Transform.lossyScale](https://docs.unity3d.com/ja/6000.0/ScriptReference/Transform-lossyScale.html) 문서도 전단된 변환을 세 성분의 스케일 벡터만으로 정확히 나타낼 수 없다고 명시합니다.

아래는 실제 Unity C# API를 사용하는 진단 예제입니다. 부모에는 (2, 1, 1) 스케일, 자식에는 Z축 45도 회전과 (1, 1, 1) 스케일을 설정하고, 이 컴포넌트를 자식에 붙여 보세요. 두 오브젝트 모두 상위에 다른 변환이 없다고 가정합니다.

```csharp
using UnityEngine;

public class BasisProbe : MonoBehaviour
{
    void Start()
    {
        Matrix4x4 m = transform.localToWorldMatrix;
        Vector3 x = m.MultiplyVector(Vector3.right);
        Vector3 y = m.MultiplyVector(Vector3.up);

        if (x.sqrMagnitude < 1e-12f ||
            y.sqrMagnitude < 1e-12f)
        {
            Debug.LogWarning("Degenerate basis");
            return;
        }

        float cosine = Mathf.Clamp(
            Vector3.Dot(x.normalized, y.normalized),
            -1f, 1f);
        float angle = Mathf.Acos(cosine) * Mathf.Rad2Deg;
        Debug.Log($"dot={Vector3.Dot(x, y)}, angle={angle}");
        Debug.DrawRay(transform.position, x, Color.red, 5f);
        Debug.DrawRay(transform.position, y, Color.green, 5f);
    }
}
```

예제 조건에서 수학적으로 예상하는 출력은 내적 약 -1.5, 각도 약 126.87도입니다. 이는 실제 엔진에서 채집한 로그가 아닙니다. `MultiplyVector`는 이동을 제외한 행렬의 선형 부분을 적용하므로 변환된 기저를 관찰하는 데 적합합니다. 정규화한 내적은 축 길이가 달라도 비교할 수 있습니다.

엔진의 Transform API에는 월드 회전과 스케일을 읽는 편리한 속성이 있지만, 화면에 표시되는 기저를 조사할 때는 월드 행렬의 실제 열을 확인해야 합니다. [Transform.SetParent](https://docs.unity3d.com/ja/6000.0/ScriptReference/Transform.SetParent.html)의 worldPositionStays 옵션도 전단을 포함한 임의의 아핀 행렬을 TRS로 정확히 저장할 수 있게 만드는 것은 아닙니다.

## 계층을 어떻게 설계하면 좋을까요?

포탑이 독립적으로 회전해야 한다면 스케일을 적용하는 시각 요소와 회전을 담당하는 게임플레이 피벗을 분리할 수 있습니다. 예를 들어 균일 스케일의 루트 아래에 차체의 시각 메시와 포탑 피벗을 형제 노드로 두고 차체 메시만 늘리는 방식입니다. 포탑의 크기도 바꿔야 한다면 포탑 피벗 아래의 시각 노드에 적용하세요.

이 구조는 예측 가능한 직각과 회전 축을 유지하기 쉽지만, 아트가 의도한 부모의 전체 변형을 자식에게 자동 전달하지 않는다는 손익이 있습니다. 전단이 의도된 표현이라면 행렬을 유지할 수 있는 렌더링 경로를 사용하고 콜라이더나 물리 쿼리가 같은 변환을 지원하는지 따로 검토해야 합니다.

## 오늘 얻어갈 것

부모의 크기만 변경했는데 자식의 직각이 무너진 이유는 회전된 자식 기저가 부모의 비균일 스케일을 다시 통과했기 때문입니다. 축의 길이가 같다고 직교한다는 뜻은 아닙니다.

Hierarchy에서 비균일 스케일과 회전이 만나는 경계를 찾고, 월드 행렬의 두 축을 정규화한 뒤 내적을 확인해 보세요. Scene 뷰에서 기저와 콜라이더를 함께 비교하고 부모 변경 전후의 메시 모서리가 유지되는지도 검사합니다. 구조 변경의 비용이 궁금하다면 동일한 장면으로 CPU Profiler의 Transform 갱신 비용을 비교하되, 전단 여부만으로 성능 비용을 추정하지는 마세요.

## 출처

- [Unity 6.0 — Transform 매뉴얼](https://docs.unity3d.com/kr/6000.0/Manual/class-Transform.html): 비균일 스케일과 자식 회전의 제약.
- [Unity 6.0 — Transform.lossyScale](https://docs.unity3d.com/ja/6000.0/ScriptReference/Transform-lossyScale.html): 월드 스케일 벡터와 행렬 표현의 차이.
- [Unity 6.0 — Transform.SetParent](https://docs.unity3d.com/ja/6000.0/ScriptReference/Transform.SetParent.html): 부모 변경 옵션.
- [Godot 4.5 — Transform2D](https://docs.godotengine.org/en/4.5/classes/class_transform2d.html): 기저, 전단, 아핀 역행렬.

2027년 1월 1일 확인한 자료를 바탕으로 구성했습니다. 그림과 수치 예제는 직접 계산한 모형입니다.
