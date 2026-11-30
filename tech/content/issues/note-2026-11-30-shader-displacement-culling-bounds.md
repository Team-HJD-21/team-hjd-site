# 바람에 흔들리는 풀은 왜 화면 가장자리에서 갑자기 사라질까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## 바람은 계속 부는데 풀이 사라집니다

잔디의 정점 위치를 셰이더에서 흔들어 자연스러운 바람을 표현했다고 해 보겠습니다. 카메라를 조금 돌리자 아직 화면 안으로 들어올 수 있는 풀이 통째로 사라집니다. 머티리얼은 그대로이고, 셰이더의 바람 계산도 잘못되지 않았습니다. 어디를 살펴봐야 할까요?

정점 변형(Vertex Displacement)은 렌더링할 때 정점의 위치를 바꾸는 기법입니다. CPU가 가진 원본 메시를 매 프레임 수정하지 않고도 GPU에서 풀이나 파도의 움직임을 표현할 수 있습니다. 그런데 그 물체를 그릴지 결정하는 단계는 실제 변형된 정점보다 먼저 실행될 수 있습니다. 오늘은 이 순서 때문에 발생하는 가시성 오류를 계산해 보겠습니다.

## 그리기 전에 물체를 거르는 기준

시야 절두체 컬링(View Frustum Culling)은 카메라의 시야 영역 밖에 있는 물체를 그리기 후보에서 제외하는 과정입니다. 일반적인 원근 카메라의 시야는 가까운 면과 먼 면 사이를 잘라낸 피라미드 모양의 입체입니다. 직교 카메라라면 직육면체에 해당합니다. 보통 이 영역을 둘러싼 여섯 평면으로 물체의 위치를 검사할 수 있습니다.

정점 수천 개를 매번 검사하는 대신 물체를 감싸는 단순한 형태를 사용합니다. 축 정렬 경계 상자(Axis-Aligned Bounding Box, AABB)는 해당 좌표계의 x, y, z축과 나란한 직육면체입니다. 중심 c와 각 축의 반길이 e로 표현하면 모든 점의 범위를 알 수 있습니다.

이때 중요한 조건은 경계 상자가 **실제로 그려질 수 있는 모든 정점**을 포함해야 한다는 것입니다. 상자가 너무 크면 보이지 않는 물체를 후보로 남길 수 있지만, 너무 작으면 보이는 물체를 잘못 제외합니다.

Unity 6.0의 [Renderer.localBounds 공식 문서](https://docs.unity3d.com/6000.0/Documentation/ScriptReference/Renderer-localBounds.html)는 사용자 정의 정점 변형으로 기본 경계가 부정확해지는 상황을 별도 경계 설정의 사용 사례로 명시합니다. 여기서 다루는 것은 일반적인 메시 렌더러의 공간 컬링 모델이며, 모든 렌더링 경로가 CPU에서 동일한 알고리즘을 실행한다고 가정하지는 않습니다.

## 화면 경계 x = 5에서 계산해 보기

직교 카메라의 오른쪽 평면을 x = 5라고 놓고, 왼쪽이 보이는 영역이라고 가정하겠습니다. 다른 다섯 평면은 모두 통과하는 상황입니다. 오브젝트에는 회전과 스케일이 없고, x 방향으로 5.5만큼 이동한 상태입니다. 원래 메시의 로컬 x 범위는 -0.3에서 0.3입니다.

셰이더가 로컬 x 방향으로 최대 0.6m씩 양쪽으로 흔든다고 합시다. 예를 들어 변위가 `0.6 * sin(phase)`라면 사인 값의 범위가 -1에서 1이므로 최대 절댓값은 0.6입니다.

| 검사 범위 | 최소 x | 최대 x | 오른쪽 평면 결과 |
| --- | ---: | ---: | --- |
| 원본 메시 | 5.2 | 5.8 | 제외 |
| 왼쪽 최대 변위 순간 | 4.6 | 5.2 | 일부 진입 가능 |
| 모든 변위를 포함하는 경계 | 4.6 | 6.4 | 후보 유지 |

원본 경계의 가장 왼쪽이 5.2이므로 경계 5를 넘지 못합니다. 하지만 왼쪽으로 0.6 이동한 순간에는 x = 4.6인 정점이 생길 수 있습니다. 원본 경계만 이용해 그리기 후보를 제외했다면, 셰이더가 이 위치를 만들어낼 기회 자체가 없습니다.

![x=5 시야 경계와 원래 메시 범위 5.2~5.8, 왼쪽 변형 순간 4.6~5.2, 확장 범위 4.6~6.4의 비교](assets/culling-boundary.svg)

*직접 만든 수치 개념도입니다. 모든 행은 동일한 x축을 사용하며, 왼쪽 변위 순간의 범위는 메시 전체에 같은 변위를 적용한 경우입니다. 실제 엔진 캡처가 아닙니다.*

최대 변위를 미리 포함하려면 로컬 최소 x에서 0.6을 빼고 최대 x에 0.6을 더합니다. 경계의 중심은 그대로이며 반길이는 0.3에서 0.9로 늘어납니다. 매 프레임 실제 사인 값을 CPU에서 다시 계산할 필요는 없습니다.

## 여덟 꼭짓점을 한 번의 평면 검사로 줄이기

카메라의 평면 하나를 법선 n과 상수 d로 표현하겠습니다. 안쪽을 향하는 법선을 사용해 점 p에 대한 값 `dot(n, p) + d`가 0 이상이면 안쪽이라고 정의합니다.

AABB의 모든 점은 중심 c에 각 축 반길이 e 이내의 오프셋을 더한 위치입니다. 평면 방향으로 가장 안쪽에 있는 꼭짓점을 구할 때는 각 축에서 법선 성분과 같은 부호의 오프셋을 고르면 됩니다. 따라서 중심의 평면 값 s에 투영 반경 r을 더하면 최대값이 됩니다.

```text
s = dot(n, c) + d
r = abs(n.x)*e.x + abs(n.y)*e.y + abs(n.z)*e.z
maxPlaneValue = s + r
```

이 최대값조차 0보다 작으면 상자 전체가 평면 밖에 있습니다. 반대로 0 이상이면 이 평면만으로는 제외할 수 없습니다. 여섯 평면 중 하나라도 전체가 밖이라는 결과를 내면 후보를 제외할 수 있습니다. Fabian Giesen의 2010년 10월 17일 [View frustum culling](https://fgiesen.wordpress.com/2010/10/17/view-frustum-culling/)은 이 중심·반길이 방식과 꼭짓점 검사의 관계를 정리한 자료입니다.

앞의 오른쪽 평면은 n = (-1, 0, 0), d = 5입니다. 중심 x = 5.5이므로 s = -0.5입니다. 원본 반길이 0.3을 사용하면 최대값이 -0.2입니다. 확장 반길이 0.9를 사용하면 최대값은 0.4입니다.

![동일한 중심 평면 값 -0.5에 반길이 0.3과 0.9를 더해 -0.2와 0.4가 되는 비교](assets/plane-support.svg)

*직접 만든 평면 검사 수치 도식입니다. 양수 쪽이 평면 안쪽이며, 이 예에서는 법선이 단위 벡터입니다.*

이 검사는 실제 화면에 픽셀이 나타난다는 보장이 아닙니다. 큰 상자가 절두체의 모서리 부근에서 각 평면 검사를 통과해도 실제 절두체와 겹치지 않을 수 있습니다. [Unity GeometryUtility.TestPlanesAABB](https://docs.unity3d.com/6000.0/Documentation/ScriptReference/GeometryUtility.TestPlanesAABB.html) 문서도 이러한 보수적인 판정의 한계를 설명합니다.

## Unity에서 변형 범위를 렌더러에 전달하기

Unity 6.0의 일반 MeshRenderer에 붙이는 C# 예제입니다. 메시에는 x축으로만 최대 0.6의 로컬 변위를 적용하는 셰이더가 이미 설정되어 있다고 가정합니다. 이 스크립트는 셰이더를 변경하지 않고 경계만 관리합니다.

```csharp
using UnityEngine;

[RequireComponent(typeof(MeshRenderer), typeof(MeshFilter))]
public sealed class WindCullBounds : MonoBehaviour
{
    [SerializeField, Min(0f)] private float maxOffsetX = 0.6f;
    private MeshRenderer target;

    private void OnEnable()
    {
        target = GetComponent<MeshRenderer>();
        ApplyBounds();
    }

    public void ApplyBounds()
    {
        Mesh mesh = GetComponent<MeshFilter>().sharedMesh;
        if (mesh == null) return;

        // 매번 원본 메시 경계에서 시작합니다.
        Bounds bounds = mesh.bounds;
        Vector3 e = bounds.extents;
        e.x += Mathf.Max(0f, maxOffsetX);
        bounds.extents = e;
        target.localBounds = bounds;
    }

    private void OnDisable()
    {
        if (target != null)
            target.ResetLocalBounds();
    }
}
```

이 컴포넌트가 렌더러 경계 설정을 단독 소유하고, 활성화된 뒤에만 ApplyBounds를 호출하며, 메시가 고정되어 있다는 전제입니다. 풀의 최대 흔들림이나 메시가 런타임에 달라진다면 변형이 커지기 전에 경계를 갱신해야 합니다. 다른 스크립트가 이미 경계를 관리한다면 서로 덮어쓰지 않도록 하나의 관리 지점으로 모으세요.

기존 경계에 반복해서 값을 더하면 호출할 때마다 상자가 커집니다. 따라서 코드에서는 공유 메시의 기본 경계에서 출발합니다. 메시 자체는 변경하지 않습니다. Unity 공식 문서에 따르면 사용자 정의 localBounds는 장면이나 프리팹에 저장되는 설정이 아니므로 런타임에 적용하고 필요할 때 ResetLocalBounds로 해제합니다.

Mesh.RecalculateBounds는 CPU 메시 정점 데이터를 기준으로 경계를 계산합니다. 셰이더 내부에서만 일어나는 변형 범위를 자동으로 포함하는 기능으로 오해하면 안 됩니다. 또한 위 예제는 로컬 변위를 가정합니다. 셰이더가 월드 좌표에서 이동시키거나 오브젝트가 회전·비균일 스케일을 사용한다면 좌표계에 맞춰 변위 범위를 산정해야 합니다.

Godot 4.5에서도 GeometryInstance3D의 custom_aabb로 경계를 대체하거나 extra_cull_margin으로 여유를 추가할 수 있습니다. 같은 종류의 문제를 해결하되 두 엔진의 API와 경계 관리 방식은 구분해야 합니다.

## 크게 잡으면 언제나 좋을까요?

경계가 커지면 화면과 겹칠 가능성이 높아져 컬링이 덜 효과적일 수 있습니다. 풀을 큰 단위로 묶어 그리는 경우 그룹 전체가 후보로 남는 비용도 함께 고려해야 합니다. 반대로 타이트한 경계를 만들기 위해 모든 정점의 실제 변위를 CPU에서 재현한다면 원래 GPU로 옮겼던 계산을 되돌리는 셈이 될 수 있습니다.

먼저 셰이더 수식과 파라미터 범위에서 보수적인 최대 변위를 구하세요. 메시가 여러 방향으로 변형되면 각 축의 최대 변위를 포함합니다. 필요하다면 공간적으로 작은 그룹으로 나누고, 그룹마다 변형 범위를 포함한 경계를 계산합니다. 후보 개수뿐 아니라 드로우 제출 비용, GPU 정점 작업량, 프레임 시간도 함께 측정해야 합니다. 이 예시의 경계 폭은 0.6m에서 1.8m가 되지만 그리기 비용이 정확히 세 배가 된다는 뜻은 아닙니다.

## 오늘 얻어갈 것

화면 가장자리에서 풀이 사라지는 이유는 바람 수식보다 렌더러가 사용하는 경계가 실제 정점의 이동 가능 범위를 포함하지 못하기 때문일 수 있습니다.

디버깅할 때는 먼저 Renderer.localBounds와 Renderer.bounds를 구분하여 로컬·월드 경계의 크기를 확인하세요. 씬 뷰에서 상자를 그려 실제 변형이 상자 밖으로 나가는지 확인하고, 바람 세기를 고정한 재현 장면에서 카메라를 움직여 보세요. 프레임 디버거로 해당 카메라 패스의 드로우가 사라지는 위치를 확인하고, 경계를 고친 뒤 동일한 장면에서 CPU 및 GPU 프레임 시간을 비교하면 됩니다. 드로우가 없다는 사실만으로 컬링의 종류를 단정하지 말고 레이어, 거리, 가림 컬링 등의 다른 조건도 구분하세요.

좋은 경계는 작기만 한 상자가 아닙니다. 실제로 그릴 수 있는 모든 형태를 빠뜨리지 않으면서도 불필요한 후보를 적게 남기는 상자입니다.

## 출처

- [Fabian Giesen — View frustum culling](https://fgiesen.wordpress.com/2010/10/17/view-frustum-culling/) (2010-10-17), 중심·반길이 방식의 평면 검사.
- [Unity 6.0 — Renderer.localBounds](https://docs.unity3d.com/6000.0/Documentation/ScriptReference/Renderer-localBounds.html), 셰이더 변형과 사용자 정의 경계.
- [Unity 6.0 — GeometryUtility.TestPlanesAABB](https://docs.unity3d.com/6000.0/Documentation/ScriptReference/GeometryUtility.TestPlanesAABB.html), 보수적인 평면 검사와 거짓 양성.
- [Unity 6.0 — Mesh.RecalculateBounds](https://docs.unity3d.com/jp/current/ScriptReference/Mesh.RecalculateBounds.html), 메시 정점 기반 경계 계산.
- [Godot 4.5 — GeometryInstance3D](https://docs.godotengine.org/en/4.5/classes/class_geometryinstance3d.html), custom_aabb와 extra_cull_margin.

공식 API 문서는 2026-11-30 확인했습니다.
