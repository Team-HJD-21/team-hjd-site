# 레이캐스트 버퍼를 재사용했는데 왜 가까운 물체를 놓칠까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## 클릭한 물체보다 뒤쪽 물체가 선택됩니다

3D 게임에서 마우스로 물체를 가리켜 선택하는 기능을 만들었습니다. 여러 충돌 결과 중 특정 콜라이더는 무시하고 가장 가까운 나머지 결과를 선택합니다. 매번 배열을 만드는 대신 Unity의 Physics.RaycastNonAlloc으로 바꾼 뒤부터는 물체가 많은 곳에서 가끔 뒤쪽 물체를 선택합니다. 거리순 정렬까지 했는데 왜 가까운 물체가 빠질까요?

레이캐스트(Raycast)는 시작점에서 지정한 방향으로 광선을 보내 물리 장면과 교차하는 지점을 질의하는 방법입니다. 물리 시뮬레이션의 충돌 이벤트와 달리 호출한 시점의 물리 장면을 대상으로 질문합니다. 이번에는 3D Physics API의 결과 저장 방식에 집중합니다.

## 배열을 재사용한다는 것

Unity 6.0의 [Physics.RaycastAll](https://docs.unity.com/ja-jp/engine/6000.0/script-reference/unityengine/physics/raycastall)은 결과 배열을 반환하며, 순서가 거리순이라고 보장하지 않습니다. [Physics.RaycastNonAlloc](https://docs.unity.com/en-us/engine/6000.0/script-reference/unityengine/physics/raycastnonalloc)은 호출자가 마련한 배열에 결과를 기록하고 기록한 개수를 반환합니다. 배열의 반복 할당을 피하는 대신 수용 가능한 결과 수가 제한됩니다.

버퍼 포화(Buffer Saturation)는 결과를 담을 공간이 모두 채워진 상태입니다. NonAlloc 질의는 버퍼가 가득 차면 탐색을 끝낼 수 있습니다. 특히 공식 문서는 이 경우 저장된 결과가 가장 가까운 충돌들일 것이라는 보장이 없다고 명시합니다.

버퍼가 꽉 찼다고 해서 반드시 누락이 발생한 것은 아닙니다. 정확히 배열 길이만큼만 충돌했을 수도 있습니다. 하지만 반환 개수만으로 두 상황을 구별할 수 없습니다. 반환 개수가 배열 길이와 같으면 완전성을 증명하지 못한 상태로 다루어야 합니다.

## 세 물체와 두 칸의 결과 버퍼

카메라에서 광선을 보내 세 물체와 교차한다고 가정합니다. 거리 2m, 5m, 9m에 결과가 있고, 5m의 콜라이더는 게임 규칙상 선택하지 않습니다.

![2m, 5m, 9m의 교차점 중 용량 2인 버퍼에 9m와 5m만 들어온 가상의 상황과 전체 결과를 확인한 경우를 비교한 그림.](assets/raycast-capacity.svg)

*직접 만든 개념도입니다. 결과 순서와 누락 조합은 API 계약에서 허용되는 가상의 예시이며 실제 Unity 실행을 기록한 것이 아닙니다.*

| 구분 | 반환된 거리 | 제외 후 최솟값 |
|---|---|---:|
| 충분한 전체 결과 | 9, 5, 2m | 2m |
| 용량 2의 가상 포화 결과 | 9, 5m | 9m |
| 포화 결과를 거리순 정렬 | 5, 9m | 9m |

정렬은 있는 데이터의 순서를 바꿀 뿐, 존재하지 않는 2m 결과를 되찾아 주지 않습니다. 가장 가까운 후보를 고르는 문제라면 전체 정렬도 필요하지 않습니다. 모든 유효한 결과를 한 번씩 검사하면서 최솟값을 기억하면 됩니다. 결과가 n개일 때 선형 탐색은 O(n), 비교 기반 전체 정렬은 일반적으로 O(n log n) 규모의 연산을 사용합니다. 이 비교는 물리 장면을 탐색하는 엔진 내부 비용과는 별개입니다.

## 포화를 감지하는 C# 구현

다음은 Unity 6.0의 실제 API를 이용한 재사용 가능한 선택기입니다. 초기 용량을 양수로 제한하고, 가득 찬 경우에만 RaycastAll로 전체 결과를 다시 구합니다. 장면이 두 질의 사이에 바뀌지 않는 동기 호출이며 같은 레이어 마스크, 거리, 트리거 설정을 사용한다고 가정합니다.

```csharp
using System;
using UnityEngine;

public sealed class NearestHitPicker
{
    private readonly RaycastHit[] buffer;
    public int SaturatedQueries { get; private set; }

    public NearestHitPicker(int capacity)
    {
        if (capacity <= 0)
            throw new ArgumentOutOfRangeException(nameof(capacity));
        buffer = new RaycastHit[capacity];
    }

    public bool TryPick(Ray ray, float maxDistance,
                        int mask, Collider ignored,
                        out RaycastHit nearest)
    {
        const QueryTriggerInteraction triggers =
            QueryTriggerInteraction.Ignore;

        int count = Physics.RaycastNonAlloc(
            ray, buffer, maxDistance, mask, triggers);

        RaycastHit[] hits = buffer;
        if (count == buffer.Length)
        {
            SaturatedQueries++;
            hits = Physics.RaycastAll(
                ray, maxDistance, mask, triggers);
            count = hits.Length;
        }

        nearest = default;
        bool found = false;
        for (int i = 0; i < count; ++i)
        {
            RaycastHit hit = hits[i];
            if (hit.collider == null ||
                hit.collider == ignored)
                continue;

            if (!found || hit.distance < nearest.distance)
            {
                nearest = hit;
                found = true;
            }
        }
        return found;
    }
}
```

선택기는 초기화 시 한 번 생성해 반복 호출합니다. 반환된 count까지만 읽기 때문에 이전 질의가 남긴 배열 뒷부분을 잘못 처리하지 않습니다. 같은 거리에 여러 콜라이더가 있을 때는 먼저 발견한 것을 고릅니다. 순서가 정의되지 않으므로 동률에서 일관된 게임 규칙이 필요하면 별도의 안정적인 우선순위를 명시해야 합니다. 이 선택기는 동시 호출용이 아니며 콜라이더 하나를 제외하는 예제입니다.

포화되지 않으면 결과 배열을 새로 만들지 않고 한 번의 질의로 처리합니다. 포화되면 두 번째 질의와 새 배열의 할당이 발생합니다. 정확성을 유지하기 위한 의도적인 비용입니다. 예를 들어 1,000회 중 20회 포화된다면 이 정책은 NonAlloc 질의 1,000회와 추가 전체 질의 20회를 수행합니다. 이는 가상의 호출 수이며 밀리초나 GC 할당량을 측정한 결과는 아닙니다.

## 가장 가까운 한 결과만 필요하다면

콜라이더별 추가 제외 규칙 없이 광선이 만난 가장 가까운 물체 하나만 필요하다면, 처음부터 [Physics.Raycast의 out RaycastHit 오버로드](https://docs.unity.com/en-us/engine/6000.0/script-reference/unityengine/physics/raycast)를 쓰는 것이 더 직접적입니다. 여러 결과를 담는 배열이 필요하지 않으며, 필터를 통과한 가장 가까운 충돌 정보를 받습니다.

레이어 마스크(Layer Mask)는 질의에 포함할 물리 레이어의 비트 집합입니다. 레이어나 트리거 설정으로 제외 규칙을 표현할 수 있다면 엔진의 질의 조건으로 먼저 처리합니다. 반대로 벽을 통과하지 않는 선택 기능을 만들 때는 벽을 제외하고 뒤쪽 물체를 고르는 규칙을 사용하면 안 됩니다. 벽의 차단 여부까지 게임 규칙으로 설계해야 합니다. Unity의 Raycast 계열은 광선 시작점이 콜라이더 내부인 경우 해당 콜라이더를 검출하지 않는다는 제약도 있으므로 카메라와 광선의 시작 위치를 확인합니다.

수십 개의 AI 감지 광선을 매 프레임 실행한다면 별도의 최적화 축도 있습니다. [Unity 6.0 RaycastCommand](https://docs.unity.com/en-us/engine/6000.0/script-reference/unityengine/raycastcommand)는 여러 질의를 잡으로 예약해 비동기로 처리합니다. 하지만 이것도 결과 저장 공간을 없애 주지는 않습니다. 명령 인덱스 N의 결과는 N × maxHits에서 시작하고, 유효하지 않은 첫 번째 결과의 collider가 null이면 거기에서 읽기를 끝내야 합니다. 그 이후 슬롯은 이번 질의에서 덮어쓰지 않았을 수 있습니다. 잡이 완료되기 전에는 결과 버퍼를 읽지 않습니다. 이는 다중 질의의 실행 방식과 버퍼의 완전성이 서로 다른 설계 문제라는 점을 보여줍니다.

## 오늘 얻어갈 것

가까운 물체를 놓친 원인은 정렬이 잘못된 것이 아니라, 결과 버퍼가 가득 찼을 때 가까운 충돌이 이미 빠져 있을 수 있다는 점입니다. NonAlloc을 쓴다면 반환 개수와 용량이 같을 때의 정책을 정해야 합니다. 결과가 하나만 필요하면 단일 Raycast를, 여러 결과가 필요하면 충분한 재사용 버퍼와 안전한 포화 처리 경로를 선택합니다.

에디터에서 거리 2m, 5m, 9m의 세 교차점과 용량 2의 버퍼를 구성하고, 실제 반환 순서에 관계없이 전체 질의와 최종 선택 결과가 일치하는지 확인해 보세요. 광선 시작점, 레이어, 트리거, 무시할 콜라이더도 각각 시험합니다. 프로파일러에서는 GC Alloc뿐 아니라 질의 호출 수, 포화 횟수, 전체 질의로 되돌아간 횟수와 CPU 시간을 함께 기록합니다. 배열 용량을 늘리는 비용과 재질의 비용은 실제 게임 장면에서 판단하면 됩니다.

## 출처

- [Unity 6.0 — Physics.RaycastNonAlloc](https://docs.unity.com/en-us/engine/6000.0/script-reference/unityengine/physics/raycastnonalloc): 버퍼 용량, 반환 개수, 결과 순서 및 포화 시 최근접 결과 보장 여부.
- [Unity 6.0 — Physics.RaycastAll](https://docs.unity.com/ja-jp/engine/6000.0/script-reference/unityengine/physics/raycastall): 전체 결과와 순서, 광선 시작점 제약.
- [Unity 6.0 — Physics.Raycast](https://docs.unity.com/en-us/engine/6000.0/script-reference/unityengine/physics/raycast): 단일 최근접 결과와 질의 필터.
- [Unity 6.0 — RaycastCommand](https://docs.unity.com/en-us/engine/6000.0/script-reference/unityengine/raycastcommand): 비동기 잡, 결과 슬롯과 첫 무효 결과 처리.

자료 확인일: 2026-12-21. 거리와 호출 수는 설명을 위해 구성한 예시이며 Unity 에디터에서의 실행 및 성능 측정은 수행하지 않았습니다.
