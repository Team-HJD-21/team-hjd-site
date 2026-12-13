# 작업을 두 개 예약했는데 왜 워커 스레드는 번갈아 쉴까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## 병렬로 바꿨는데 작업 시간이 줄지 않습니다

적의 위치 배열을 받아 가까운 적을 찾고, 왼쪽에 있는 적을 따로 표시하는 시스템을 만들었습니다. 두 계산을 Unity Job System으로 옮겼는데 첫 작업의 핸들을 두 번째 작업의 의존성으로 넘기자 오히려 워커가 번갈아 일합니다. 두 계산은 서로의 결과를 사용하지 않는데 왜 기다려야 할까요?

**작업 의존성(Job Dependency)**은 어떤 작업이 시작하기 전에 완료되어야 하는 다른 작업을 지정하는 관계입니다. 멀티스레딩은 동시에 실행할 수 있는 일을 찾는 데서 출발하지만, 실제로는 어떤 일을 기다려야 하는지를 표현하는 것도 중요합니다. 오늘은 적 세 마리의 위치를 처리하는 작은 예제로 그 관계를 설계해 보겠습니다.

## 같은 데이터를 읽는 것과 변경하는 것은 다릅니다

적의 x 좌표가 -3, 4, -6이라고 가정합니다. 작업 A는 좌표를 제곱해 원점과의 거리 제곱 배열을 만듭니다. 작업 B는 좌표가 음수인지 검사해 왼쪽에 있는 적을 표시합니다. 작업 C는 두 결과를 합쳐 원점으로부터 거리가 5 이하이고 왼쪽에 있는 적만 선택합니다. 거리 제곱을 쓰면 이 비교에서는 제곱근을 계산할 필요가 없습니다.

| 적 | x 좌표 | A: 거리 제곱 | B: 왼쪽 여부 | C: 선택 |
|---|---:|---:|---:|---:|
| 0 | -3 | 9 | 1 | 1 |
| 1 | 4 | 16 | 0 | 0 |
| 2 | -6 | 36 | 1 | 0 |

A와 B가 공유하는 것은 입력 좌표뿐입니다. 각자의 출력 배열은 별도입니다. 두 작업이 끝나기 전까지 좌표를 바꾸지 않는다면 둘을 순서대로 실행할 이유가 없습니다. 반면 C는 A와 B가 만든 배열을 모두 읽어야 하므로 두 작업의 완료를 기다려야 합니다.

이처럼 작업을 정점으로, 완료 순서 제약을 방향 간선으로 표현한 구조를 **방향 비순환 그래프(Directed Acyclic Graph, DAG)**라고 합니다. 순환이 없다는 것은 어떤 작업도 자신이 끝나야만 시작할 수 있는 작업을 다시 기다리지 않는다는 뜻입니다.

Unity 6.0의 [NativeContainer 문서](https://docs.unity3d.com/6000.0/Documentation/Manual/job-system-native-container.html)는 동일 컨테이너를 여러 Job에서 읽는 것은 허용하지만 쓰기가 겹치는 경우 의존성이 필요하다고 설명합니다. 작업 구조체에서 읽기 전용 입력을 `[ReadOnly]`로 선언하면 안전 검사에 접근 의도를 전달할 수 있습니다. 이 속성은 읽기 전용 접근을 선언하는 것이지 메모리의 복사본을 자동으로 만드는 기능은 아닙니다.

## 불필요한 간선 하나가 병렬성을 없앱니다

작업 A에 4ms, B에 6ms, C에 2ms가 걸린다고 가정하겠습니다. 워커가 두 개 이상이고 예약 비용이나 다른 작업의 간섭이 없다는 단순 모델입니다.

A가 끝난 뒤 B를 실행하고 B가 끝난 뒤 C를 실행하면 4 + 6 + 2 = 12ms가 필요합니다. 하지만 A와 B를 독립적으로 예약하면 둘 중 늦게 끝나는 B의 6ms 이후 C를 시작할 수 있습니다. 결과를 얻기까지 6 + 2 = 8ms입니다.

![A 4ms, B 6ms, C 2ms를 직렬 실행한 12ms와 A 및 B를 동시에 시작하고 C가 두 작업을 기다리는 8ms 비교](assets/job-timeline.svg)

*직접 제작한 개념도. 주어진 실행 시간을 가정한 이론적인 시간선이며 Unity에서 측정한 성능 수치가 아닙니다.*

그래프에서 시작부터 끝까지 걸리는 시간이 가장 긴 의존 경로를 **임계 경로(Critical Path)**라고 합니다. 위 모델의 직렬 경로는 A-B-C의 12ms이고, 독립 경로의 임계 경로는 B-C의 8ms입니다. 작업 시간을 합산한 총량은 두 경우 모두 12ms입니다. 일을 줄인 것이 아니라 일을 겹쳐 처리한 것입니다. 실제 실행에서는 워커 수, 메모리 대역폭, 스케줄링 비용에 따라 결과가 달라집니다.

## Unity에서 두 작업의 결과를 합치기

Unity 6.0에서 `Schedule`은 작업을 예약하고 `JobHandle`을 반환합니다. 그 핸들을 다른 작업의 예약에 넘겨 선행 작업을 지정할 수 있습니다. `JobHandle.CombineDependencies`는 여러 선행 핸들을 하나로 묶어 다음 작업이 모두 완료된 뒤 진행하도록 합니다.

다음은 Unity 프로젝트 안에서 사용할 수 있는 C# 예제입니다. 세 Job은 각각 하나의 워커 작업으로 예약되며, 배열 내부의 반복을 병렬로 나누는 예제는 아닙니다. 정수 좌표의 절댓값은 6 이하인 이번 예제로 제한합니다.

```csharp
using Unity.Collections;
using Unity.Jobs;
using UnityEngine;

public static class EnemySelectionExample
{
    struct DistanceJob : IJob
    {
        [ReadOnly] public NativeArray<int> X;
        public NativeArray<int> DistanceSquared;

        public void Execute()
        {
            for (int i = 0; i < X.Length; i++)
                DistanceSquared[i] = X[i] * X[i];
        }
    }

    struct SideJob : IJob
    {
        [ReadOnly] public NativeArray<int> X;
        public NativeArray<int> IsLeft;

        public void Execute()
        {
            for (int i = 0; i < X.Length; i++)
                IsLeft[i] = X[i] < 0 ? 1 : 0;
        }
    }

    struct SelectJob : IJob
    {
        [ReadOnly] public NativeArray<int> DistanceSquared;
        [ReadOnly] public NativeArray<int> IsLeft;
        public NativeArray<int> Selected;

        public void Execute()
        {
            for (int i = 0; i < Selected.Length; i++)
                Selected[i] =
                    DistanceSquared[i] <= 25 && IsLeft[i] == 1
                    ? 1 : 0;
        }
    }

    public static void Run()
    {
        using var x = new NativeArray<int>(
            new[] { -3, 4, -6 }, Allocator.TempJob);
        using var distance = new NativeArray<int>(3, Allocator.TempJob);
        using var left = new NativeArray<int>(3, Allocator.TempJob);
        using var selected = new NativeArray<int>(3, Allocator.TempJob);

        JobHandle a = new DistanceJob {
            X = x, DistanceSquared = distance
        }.Schedule();

        JobHandle b = new SideJob {
            X = x, IsLeft = left
        }.Schedule();

        JobHandle both = JobHandle.CombineDependencies(a, b);
        JobHandle c = new SelectJob {
            DistanceSquared = distance,
            IsLeft = left, Selected = selected
        }.Schedule(both);

        // Main-thread work unrelated to these arrays can go here.
        c.Complete();

        Debug.Log($"{selected[0]}, {selected[1]}, {selected[2]}");
    }
}
```

예상 출력은 `1, 0, 0`입니다. 예제의 C# 코드는 Unity 에디터에서 실행하지 않았으며, 표의 결과는 정수 계산으로 확인했습니다.

만약 B를 `Schedule(a)`로 예약했다면 C가 두 결과를 안전하게 읽기는 하지만 독립적인 A와 B도 직렬화됩니다. 반대로 C를 의존성 없이 예약하면 A와 B의 쓰기가 끝나지 않았을 수 있습니다. 안전 검사가 활성화된 환경에서는 이런 충돌을 검사해 오류를 보고할 수 있지만, 검사 오류를 숨기는 것은 올바른 실행 순서를 만드는 방법이 아닙니다.

## Complete를 어디에 둘까요?

`Complete()`는 지정한 작업과 필요한 선행 작업을 완료시키는 동기화 지점입니다. 결과 배열을 읽거나 해제하기 전에 필요한 호출이지만, 예약한 직후 매번 호출하면 메인 스레드에서 독립적인 작업을 진행할 시간을 잃을 수 있습니다. 예제에서는 C를 예약한 뒤 결과를 처음 사용하는 위치에서 완료를 확인합니다.

실제 프레임이라면 적 탐색 Job을 먼저 예약하고, 그 배열과 무관한 카메라 갱신이나 다른 시스템을 실행한 뒤 적 선택 결과가 필요한 곳에서 완료할 수 있습니다. 단, 다음 프레임까지 데이터를 유지하는 구조라면 TempJob의 수명 제약과 배열 해제 시점을 별도로 설계해야 합니다. 실제 게임에서는 예제와 달리 배열을 매번 생성하지 않고 적절한 수명의 버퍼를 재사용하는 선택도 고려합니다.

작업을 나누는 데도 비용이 듭니다. 적 세 마리만 계산하는 위 코드는 학습용으로 의존 관계를 보여 주는 것이며, 실제 최적화라면 작은 순차 루프가 더 효율적일 수 있습니다. 많은 적을 처리할 때에는 각 작업의 분할 크기와 데이터 배치를 함께 측정해야 합니다.

Unity의 CPU Profiler Timeline에서는 메인 스레드와 워커 스레드를 같은 시간 축에서 확인할 수 있습니다. `JobHandle.Complete`와 `WaitForJobGroupID`가 나타나는 위치를 조사하고, Flow Events로 완료를 기다리는 작업을 추적해 보세요. [Unity 6000.6의 프로파일러 마커 문서](https://docs.unity.com/en-us/engine/6000.6/manual/analysis/profiler/markers)는 대기 구간 중 다른 Job이 실행되는 작업 훔치기(Work Stealing)도 설명합니다. 따라서 해당 마커의 전체 길이를 단순한 유휴 시간으로 판단하지 않습니다.

## 오늘 얻어갈 것

두 작업이 같은 배열을 읽는다는 이유만으로 순서 제약을 만들 필요는 없습니다. 입력을 읽기 전용으로 유지하고 출력은 분리한 다음, 실제로 두 결과가 필요한 C에만 의존성을 합치면 됩니다. 예제에서는 불필요한 A-B 간선을 없애 이론적인 완료 시간이 12ms에서 8ms로 줄었습니다.

실제 코드에서는 각 Job이 읽거나 쓰는 컨테이너를 먼저 표로 정리하고, 출력이 필요한 곳에만 의존성을 연결하세요. Profiler Timeline에서 독립 작업의 실행이 겹치는지, 메인 스레드의 완료 지점이 지나치게 이른지 확인하면 작업 자체의 계산 비용과 기다리는 비용을 구별할 수 있습니다.

## 출처

- [Unity 6.0 — Job dependencies](https://docs.unity3d.com/6000.0/Documentation/Manual/job-system-job-dependencies.html): JobHandle 및 작업 완료 순서.
- [Unity 6.0 — Introduction to NativeContainer](https://docs.unity3d.com/6000.0/Documentation/Manual/job-system-native-container.html): 읽기 전용 접근 및 안전 검사.
- [Unity 6.0 — JobHandle.CombineDependencies](https://docs.unity3d.com/6000.0/Documentation/ScriptReference/Unity.Jobs.JobHandle.CombineDependencies.html): 다중 의존성 결합.
- [Unity 6.0 — Create and run a job](https://docs.unity3d.com/6000.0/Documentation/Manual/job-system-creating-jobs.html): 예약과 완료, 메인 스레드의 결과 접근.
- [Unity 6000.6 — Profiler markers reference](https://docs.unity.com/en-us/engine/6000.6/manual/analysis/profiler/markers): 동기화 마커와 Timeline 진단.

자료 확인일: 2026-12-13. Unity 실제 실행 및 성능 측정은 수행하지 않았습니다.
