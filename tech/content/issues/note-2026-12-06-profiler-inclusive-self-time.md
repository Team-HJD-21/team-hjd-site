# 10ms짜리 함수와 5ms짜리 함수를 더하면 왜 15ms가 아닐까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## 가장 긴 막대가 범인일까요?

적 캐릭터의 AI를 최적화하려고 Unity Profiler를 열었습니다. `Enemy.Tick`에 10ms, 그 아래의 `Enemy.Solve`에 5ms가 표시됩니다. 두 줄을 합하면 15ms입니다. 그런데 실제 시간선에서 AI 갱신은 10ms 만에 끝났습니다. 나머지 5ms는 어디로 갔을까요?

오늘은 프로파일러의 숫자를 더하기 전에, 그 숫자가 어떤 시간 구간을 대표하는지 알아보겠습니다. 이 차이를 이해하면 긴 부모 함수의 코드를 무작정 고치는 대신 비용이 실제로 발생한 곳을 찾을 수 있습니다.

## 시간을 기록하는 작은 구간

**계측(Instrumentation)**은 코드의 실행 구간에 측정 지점을 삽입해 데이터를 수집하는 방식입니다. 구간을 시작할 때와 끝낼 때의 시각을 기록하면 두 시각의 차이로 경과 시간을 구할 수 있습니다. Unity에서는 이름을 붙인 프로파일러 마커(Profiler Marker)로 이러한 구간을 표시할 수 있습니다. 한 번 실행된 구간의 기록을 샘플(Sample)이라고 부르겠습니다.

같은 스레드에서 부모 샘플이 시작되고 끝나기 전에 자식 샘플이 시작되고 끝난다면, 자식의 시간은 이미 부모의 시간에 포함되어 있습니다. 이때 부모가 시작해서 끝날 때까지의 시간을 **포함 시간(Inclusive Time)**, 직접 자식 샘플의 시간을 제외한 나머지를 **자체 시간(Self Time, Exclusive Time)**이라고 합니다.

Unity 6.0의 [CPU Usage Profiler module](https://docs.unity.cn/6000.0/Documentation/Manual/ProfilerCPU.html)은 Hierarchy의 Time ms와 Self ms를 이처럼 구분합니다. Total과 Self는 해당 시간의 비율이고 Time ms와 Self ms는 밀리초 단위의 값입니다. 중요한 점은 자체 시간이 계측되지 않은 하위 함수의 시간까지 포함할 수 있다는 것입니다. 모든 함수의 기계어 실행 시간만 정확히 분리해 준다는 뜻은 아닙니다.

## 10ms를 시간선에서 분해해 보겠습니다

16ms 길이의 가상 메인 스레드 프레임을 가정하겠습니다. 그중 처음 10ms에 AI 갱신이 이루어집니다. 아래 그림과 수치는 설명을 위해 만든 가상 기록이며 Unity에서 측정한 결과가 아닙니다.

![메인 스레드의 0~10ms 부모 샘플과 준비 1~3ms, 계산 3~5ms 및 6~9ms, 적용 9~10ms 자식 샘플 및 0~1ms와 5~6ms 자체 시간](assets/sample-timeline.svg)

*직접 만든 개념도. 각 자식 샘플은 부모의 시간 구간에 포함됩니다. 하단에는 계층을 펼친 뒤 남는 자체 시간을 표시했습니다. 근거: [Unity 6.0 CPU Usage Profiler module](https://docs.unity.cn/6000.0/Documentation/Manual/ProfilerCPU.html).*

준비에 2ms, 계산에 두 번 각각 2ms와 3ms, 결과 적용에 1ms가 들었습니다. 부모 안에서 자식 샘플로 덮이지 않은 구간은 처음 1ms와 두 계산 사이의 1ms입니다.

| 샘플 이름 | Calls | Time ms | Self ms |
| --- | ---: | ---: | ---: |
| Enemy.Tick | 1 | 10 | 2 |
| Enemy.Prepare | 1 | 2 | 2 |
| Enemy.Solve | 2 | 5 | 5 |
| Enemy.Apply | 1 | 1 | 1 |

표에서 Prepare, Solve, Apply는 모두 Tick의 직접 자식이며 더 깊은 계측 구간은 없다고 가정합니다. 같은 부모 아래의 같은 이름의 두 Solve 샘플을 합쳐 표시했습니다.

직접 자식의 포함 시간만 빼면 다음과 같습니다.

`Self(Tick) = 10 - (2 + 2 + 3 + 1) = 2ms`

따라서 모든 행의 포함 시간을 더한 18ms는 프레임의 AI 갱신 시간이 아닙니다. 같은 스레드에서 이 트리의 모든 행의 자체 시간을 더한 2 + 2 + 5 + 1 = 10ms가 부모 샘플의 길이와 일치합니다. 더 깊은 자식이 있다면 부모에서 손자까지 한꺼번에 빼지 않습니다. 손자의 시간이 이미 직접 자식에 포함되어 있기 때문입니다.

계산 샘플은 두 호출을 합해 5ms이므로 호출당 평균은 2.5ms입니다. 다만 한 번이 2ms이고 다른 한 번이 3ms라는 사실은 평균만으로는 알 수 없습니다. Hierarchy의 Calls와 Timeline의 개별 구간을 함께 확인해야 하는 이유입니다.

## 코드에서 측정 경계를 직접 정해 보겠습니다

Unity 6.0의 [ProfilerMarker API](https://docs.unity.com/en-us/engine/6000.0/script-reference/unity/profiling/profilermarker)는 사용자 코드의 실행 구간에 이름을 붙이는 기능을 제공합니다. 다음은 실제 C# 코드입니다. 기존 AI 시스템의 준비, 두 그룹 계산, 결과 적용을 호출하는 동기식 래퍼입니다. 각 Action은 호출자가 기존 메서드에 미리 연결해 전달한다고 가정합니다.

```csharp
using System;
using Unity.Profiling;

public static class EnemyTickProfiler
{
    private static readonly ProfilerMarker TickMarker =
        new ProfilerMarker("Enemy.Tick");
    private static readonly ProfilerMarker PrepareMarker =
        new ProfilerMarker("Enemy.Prepare");
    private static readonly ProfilerMarker SolveMarker =
        new ProfilerMarker("Enemy.Solve");
    private static readonly ProfilerMarker ApplyMarker =
        new ProfilerMarker("Enemy.Apply");

    public static void Tick(Action prepare,
                            Action<int> solve,
                            Action apply)
    {
        using (TickMarker.Auto())
        {
            using (PrepareMarker.Auto())
                prepare();

            for (int group = 0; group < 2; ++group)
            {
                using (SolveMarker.Auto())
                    solve(group);
            }

            using (ApplyMarker.Auto())
                apply();
        }
    }
}
```

`Auto()`가 반환하는 범위 객체는 using 블록을 벗어날 때 종료 처리를 합니다. 예외가 발생하는 경우에도 정상적인 using 해제 과정에서 종료됩니다. 직접 Begin과 End를 호출할 때 발생할 수 있는 짝 불일치를 피하는 방법입니다. 마커를 static readonly로 보관하여 매 호출 때 새 이름의 마커를 만들지 않습니다.

이 코드를 사용한다고 위 그림의 10ms가 재현되는 것은 아닙니다. 실제 시간은 전달하는 AI 로직, 데이터량과 하드웨어에 따라 달라집니다. 또한 Solve가 작업을 예약하고 즉시 반환하는 함수라면 이 마커는 예약 구간을 측정할 뿐, 다른 스레드에서 실행되는 작업 전체를 측정하지 않습니다. 비동기 구간에 마커를 열린 채 넘겨주지 말고 실제 실행 위치에 별도의 마커를 배치해야 합니다.

Unity 6000.6의 [계측 추가 안내](https://docs.unity.com/en-us/engine/6000.6/manual/analysis/profiler/customizing/adding-information-code/add-markers-code)에 따르면 Auto는 범위 종료를 자동으로 처리합니다. Begin과 End는 비개발 빌드에서 조건부 컴파일로 제거되지만 Auto 호출은 완전히 제거되지 않고 최소한의 비용이 남을 수 있습니다. 개발 빌드의 계측 비용 역시 실제 비교에서 고려해야 합니다. 모든 메서드를 상세 계측하는 Deep Profiling은 오버헤드로 측정 결과를 바꿀 수 있으므로 처음에는 필요한 구간만 계측하는 편이 좋습니다.

## 최적화 후보와 실제 프레임 병목은 다릅니다

앞선 예제에서 Solve의 5ms를 3ms로 줄인다고 가정해 보겠습니다. 다른 시간 구간이 그대로이고 순차적으로 이어진다면 Tick은 8ms가 됩니다. 부모의 자체 시간 2ms만 절반으로 줄이는 경우에는 Tick이 9ms가 됩니다. 이 모델에서는 Solve를 먼저 조사하는 것이 더 큰 절감 가능성을 보여줍니다. 다만 계산을 줄일 수 있는지, 행동 품질이 유지되는지에 대한 검증은 별도입니다.

이번에는 같은 프레임의 작업 스레드가 메인 스레드의 3~9ms 구간과 동시에 6ms 동안 실행된다고 가정하겠습니다. 메인 스레드의 10ms에 작업 스레드의 6ms를 더한 16ms는 두 샘플의 시간 합일 뿐 경과 시간은 아닙니다. 둘은 6ms 동안 겹쳐 있으므로 이 구간의 시작부터 마지막 종료까지는 10ms입니다.

반대로 작업 스레드가 12ms까지 실행되고 메인 스레드가 결과를 반드시 기다려야 한다면, 대기 때문에 전체 완료가 늦어질 수 있습니다. 실행 의존성 때문에 완료 시각을 결정하는 경로를 **임계 경로(Critical Path)**라고 부릅니다. 단순히 가장 큰 Self ms 하나만 줄인다고 프레임 시간이 그만큼 줄어드는 것은 아닙니다. 대기 마커도 실제 계산량과 구별해야 합니다.

Unity의 Hierarchy는 선택된 스레드의 샘플을 집계합니다. 여러 스레드의 겹침과 대기를 볼 때에는 Timeline을 사용하세요. CPU가 GPU나 프레임 제한 때문에 기다리는 상황인지도 함께 확인해야 합니다.

## 오늘 얻어갈 것

10ms짜리 부모 함수와 그 안의 5ms짜리 자식 함수가 합쳐서 15ms가 되지 않는 이유는 자식의 5ms가 이미 부모에 들어 있기 때문입니다. 오늘 예제의 부모 포함 시간은 10ms, 자체 시간은 2ms였습니다. 가장 큰 부모 행이 반드시 최적화해야 할 함수 자체를 뜻하지는 않습니다.

Unity Profiler의 CPU Usage에서 먼저 같은 프레임을 선택하고 Hierarchy의 Time ms, Self ms, Calls를 비교해 보세요. 그 다음 Timeline에서 개별 호출과 스레드별 대기 구간을 확인하세요. 필요한 곳에만 ProfilerMarker를 추가하고, 동일한 대상 기기의 개발 빌드와 동일한 장면 조건에서 여러 프레임을 비교하는 것이 좋습니다. 최적화 전후에는 대상 샘플의 시간뿐 아니라 전체 프레임 시간과 행동 결과도 함께 확인해야 합니다.

## 출처

- [Unity 6.0 — CPU Usage Profiler module](https://docs.unity.cn/6000.0/Documentation/Manual/ProfilerCPU.html), 계층 시간과 자체 시간, 호출 수 및 스레드 선택.
- [Unity 6.0 — ProfilerMarker](https://docs.unity.com/en-us/engine/6000.0/script-reference/unity/profiling/profilermarker), 사용자 코드 계측 API.
- [Unity 6000.6 — Adding profiler markers to your code](https://docs.unity.com/en-us/engine/6000.6/manual/analysis/profiler/customizing/adding-information-code/add-markers-code), Auto 범위와 비개발 빌드에서의 차이.
- [Unity 6000.6 — Adding profiling information to your code introduction](https://docs.unity.com/en-us/engine/6000.6/manual/analysis/profiler/customizing/adding-information-code/intro), Deep Profiling 비용과 사용자 마커.

공식 문서는 2026-12-06 확인했습니다. 코드 예시는 API 문서에 근거해 작성했으며 Unity 에디터에서 실행한 결과는 아닙니다.
