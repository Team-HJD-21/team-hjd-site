# 순찰 중인 적은 왜 플레이어를 발견하고도 계속 걸어갈까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## 발견했다는 사실과 행동을 바꾸는 것은 다릅니다

경비 로봇이 순찰 지점까지 이동하는 도중 플레이어를 발견했습니다. 추격이 순찰보다 중요한 행동이므로 즉시 방향을 바꿀 것 같지만, 로봇은 순찰 지점에 도착한 뒤에야 추격을 시작합니다. 감지 코드에는 분명히 플레이어가 보인다고 기록되어 있습니다. 어디에서 행동 전환이 막혔을까요?

오늘은 이동 경로를 계산하는 방법이 아니라, 이미 실행 중인 행동을 중단하고 다른 행동을 선택하는 시점을 살펴보겠습니다. 순찰과 추격 두 가지 행동만으로 시작해서, Unreal Engine의 실제 설정과 연결해 보겠습니다.

## 실행 중인 노드를 기억하는 행동 트리

**행동 트리(Behavior Tree, BT)**는 조건과 행동을 트리 구조로 조합해 의사 결정을 표현하는 방식입니다. 실행할 일을 표현하는 **태스크(Task)**는 성공(Success), 실패(Failure), 실행 중(Running)과 같은 결과를 반환할 수 있습니다. Unreal에서는 실행 중인 결과를 In Progress로 표현합니다.

자식의 실행 순서를 결정하는 노드를 컴포지트(Composite)라고 합니다. 셀렉터(Selector)는 우선순위대로 자식을 시도해 실행 가능한 행동을 찾고, 시퀀스(Sequence)는 자식들을 순서대로 실행해 모두 성공해야 성공합니다. 오늘의 셀렉터는 왼쪽의 추격을 먼저 고려하고 오른쪽의 순찰을 대안으로 사용합니다.

**블랙보드(Blackboard)**는 의사 결정에 필요한 값을 저장하는 공간입니다. 예제에서는 HasLineOfSight라는 불리언 키에 플레이어가 보이는지를 기록합니다. **데코레이터(Decorator)**는 노드나 분기의 진입 조건 등을 지정합니다. 추격 분기에 HasLineOfSight가 참이라는 조건을 붙이면 처음 행동을 선택할 때 보이지 않는 플레이어를 추격하지 않게 할 수 있습니다.

하지만 진입 조건이 있다는 사실만으로 실행 중인 순찰을 반드시 중단하는 것은 아닙니다. 순찰의 이동 태스크가 실행 중인 동안 현재 분기를 유지하는 구현이라면, 다음 행동 선택 기회까지 추격 조건을 다시 확인하지 않을 수 있습니다.

## 조건이 바뀌는 순간을 관찰합니다

**관찰자 중단(Observer Abort)**은 관찰하던 조건이 바뀌었을 때 이미 진행 중인 행동을 중단하고 다시 선택하도록 요청하는 기능입니다. Epic Games의 [Unreal Engine 5.9 행동 트리 개요](https://dev.epicgames.com/documentation/en-us/unreal-engine/behavior-tree-in-unreal-engine---overview)는 이러한 이벤트 중심 구조를 설명합니다. 행동 트리의 조건을 매 프레임 처음부터 검사하는 방식만 가능한 것은 아닙니다.

예제의 추격 분기에 두 종류의 전환을 허용해 보겠습니다. 순찰 중 플레이어를 발견하면 낮은 우선순위의 순찰을 중단합니다. 추격 중 플레이어를 놓치면 추격 자신을 중단합니다. 이후 셀렉터가 다시 실행 가능한 분기를 선택합니다.

![셀렉터의 왼쪽 추격 분기와 오른쪽 순찰 분기, 시야 값에 따른 250ms와 750ms 행동 전환을 비교하는 그림](assets/observer-aborts.svg)

*직접 제작한 개념도입니다. 추격 분기만 시야 조건을 관찰하며 아래 시간표는 중단과 재선택이 즉시 완료된다고 가정한 설명용 모델입니다. 실제 Unreal 실행 캡처나 성능 측정값이 아닙니다.*

이때 관찰 대상은 플레이어의 위치 전체가 아니라 지금 결정에 필요한 값입니다. 플레이어가 움직일 때마다 위치 벡터가 바뀌어도 추격 가능 여부가 그대로라면 행동을 다시 선택할 이유가 없을 수 있습니다. 감지 시스템과 의사 결정의 갱신 빈도를 분리할 수 있는 지점입니다.

## 1초 동안 두 번 바뀌는 시야 조건

처음에 순찰이 이미 실행 중이라고 가정합니다. 순찰은 1초 안에 끝나지 않고 추격 역시 스스로 종료되지 않습니다. 시야 감지는 두 방식에서 동일하게 값을 제공하며 감지 자체의 비용은 제외합니다. 250ms에 플레이어가 나타나고 750ms에 사라집니다.

| 시각 | HasLineOfSight | 중단하지 않는 모델 | 양방향 관찰 중단 모델 |
| --- | --- | --- | --- |
| 0ms | false | 순찰 | 순찰 |
| 250ms | true | 순찰 유지 | 순찰 중단 후 추격 |
| 750ms | false | 순찰 유지 | 추격 중단 후 순찰 |

별도의 비교 대상으로 실행 중인 태스크도 중단할 수 있는 매 프레임 조건 검사 방식을 생각해 보겠습니다. 60Hz에서 1초간 조건을 매번 한 번 검사하면 60회입니다. 값이 바뀔 때만 이 조건을 평가하는 단순 관찰 모델에서는 2회입니다. 최초 진입 검사와 태스크 자체의 갱신은 두 계산 모두에서 제외했습니다.

동일한 조건을 관찰하는 로봇 100마리가 각각 두 번의 상태 변화를 겪는다면 6,000회와 200회입니다. 차이는 5,800회의 조건 평가입니다. 이것은 가정한 모델에서 센 호출 횟수이지 CPU 시간이 30배 빨라진다는 뜻이 아닙니다. 이벤트 전달, 관찰자 관리, 분기 탐색과 중단 비용은 추가로 필요합니다.

## 작은 모델에서 중단의 방향을 검증합니다

아래는 Unreal API가 아닌 독립 실행형 C++17 예제입니다. 시야 변화가 일어날 때마다 현재 행동과 관찰 중단의 방향을 검사합니다. 실제 엔진의 트리 탐색, 비동기 중단, 태스크 완료 처리는 생략했습니다.

```cpp
#include <cassert>

enum class Action { Patrol, Chase };
enum class AbortMode { None, Self, LowerPriority, Both };

struct Brain {
    AbortMode mode;
    bool visible = false;
    Action active = Action::Patrol;
    int evaluations = 0;
    int aborts = 0;

    void onSightChanged(bool next) {
        if (visible == next) return;
        visible = next;
        ++evaluations;

        const bool canAbortLower =
            mode == AbortMode::LowerPriority || mode == AbortMode::Both;
        const bool canAbortSelf =
            mode == AbortMode::Self || mode == AbortMode::Both;

        if (active == Action::Patrol && visible && canAbortLower) {
            ++aborts;
            active = Action::Chase;
        } else if (active == Action::Chase && !visible && canAbortSelf) {
            ++aborts;
            active = Action::Patrol;
        }
    }
};

int main() {
    Brain both{AbortMode::Both};
    both.onSightChanged(true);
    assert(both.active == Action::Chase);
    both.onSightChanged(true); // 같은 값은 변화가 아닙니다.
    both.onSightChanged(false);
    assert(both.active == Action::Patrol);
    assert(both.evaluations == 2 && both.aborts == 2);

    Brain lower{AbortMode::LowerPriority};
    lower.onSightChanged(true);
    lower.onSightChanged(false);
    assert(lower.active == Action::Chase);

    Brain none{AbortMode::None};
    none.onSightChanged(true);
    assert(none.active == Action::Patrol);
}
```

LowerPriority만 허용한 모델은 순찰 중 추격으로 전환할 수 있지만, 추격 중 조건이 거짓으로 돌아왔을 때 이 관찰자만으로 자신을 중단하지 못합니다. None은 실행 중인 행동을 중단하지 않습니다. 두 경우에도 다른 조건이나 태스크의 자연 종료가 있다면 행동은 바뀔 수 있습니다.

## Unreal Engine에서 설정하고 디버깅하기

Unreal Engine 5.9의 [Behavior Tree Quick Start](https://dev.epicgames.com/documentation/en-us/unreal-engine/behavior-tree-in-unreal-engine---quick-start-guide)에는 추격과 순찰을 전환하는 실제 예제가 있습니다. 다음은 그 원리를 작은 트리에 적용하는 설정입니다.

1. Blackboard에 Bool 타입 HasLineOfSight와 플레이어를 가리킬 Object 타입 TargetActor를 준비합니다.
2. Behavior Tree의 Selector 아래 왼쪽에 Chase 분기, 오른쪽에 Patrol 분기를 둡니다. 추격은 TargetActor를 대상으로 하는 Move To 태스크를 사용할 수 있습니다. 순찰 목표는 별도로 지정합니다.
3. Chase 분기에 Blackboard 데코레이터를 붙이고 Blackboard Key를 HasLineOfSight, Key Query를 Is Set, Notify Observer를 On Result Change, Observer Aborts를 Both로 지정합니다.
4. AI 감지 결과가 바뀌면 Blackboard 값을 갱신합니다. 추격 조건을 참으로 바꾸기 전에 유효한 TargetActor가 준비되어 있어야 합니다.

Observer Aborts 설정은 어떤 실행 영역을 중단할 수 있는지 결정합니다. [Epic의 데코레이터 레퍼런스(UE 4.27)](https://dev.epicgames.com/documentation/en-us/unreal-engine/behavior-tree-node-reference-decorators?application_version=4.27)와 위 5.9 예제에서 확인할 수 있습니다. Self는 자신의 분기를, Lower Priority는 해당 노드보다 우선순위가 낮은 실행 영역을, Both는 양쪽을 대상으로 합니다. 이것은 임의의 다른 AI나 다른 트리까지 중단하는 기능이 아닙니다.

Notify Observer의 On Result Change는 조건 결과가 바뀔 때, On Value Change는 관찰한 키 값이 바뀔 때를 기준으로 합니다. 예를 들어 Object 키가 유효한 A에서 유효한 B로 바뀌면 Is Set 결과는 그대로 참일 수 있습니다. 대상 변경도 행동 재검토에 필요하다면 값 변경을 관찰하거나 이동 태스크 자체의 목표 관찰 기능을 사용하는 등 요구에 맞춰 설계해야 합니다.

중단 요청이 발생했다고 이동이나 애니메이션이 이미 정지했다는 뜻도 아닙니다. 사용자 정의 C++ 태스크가 비동기 작업을 시작한다면 중단 시 작업을 취소하고 늦게 도착하는 완료 콜백이 새 행동을 덮어쓰지 않도록 해야 합니다. Unreal의 [UBTTask_BlueprintBase API 문서(5.5)](https://dev.epicgames.com/documentation/unreal-engine/API/Runtime/AIModule/BehaviorTree/Tasks/UBTTask_BlueprintBase?application_version=5.5)는 상속된 AbortTask의 Aborted 및 InProgress 반환과 FinishLatentAbort를 설명합니다. 이는 취소가 끝날 때까지 기다리는 중단도 가능하다는 의미입니다. 예제의 즉시 전환과 구분해야 합니다.

## 조건을 관찰하면 항상 더 좋을까요?

시야 경계에서 대상이 보였다가 가려지기를 반복하면 순찰과 추격이 계속 재시작될 수 있습니다. 상태 변화를 곧바로 행동 변화로 연결하는 대신, 시야를 잃은 뒤 일정 시간 동안 추격을 유지하거나 감지 진입과 해제 기준을 다르게 만드는 히스테리시스(Hysteresis)를 적용할 수 있습니다. 반응이 늦어지는 대신 짧은 상태 변동에 의한 중단 비용을 줄이는 선택입니다.

또한 이벤트 중심 트리라고 해서 모든 갱신이 사라지는 것은 아닙니다. 이동이나 태스크의 Tick, 감지 시스템, 주기적으로 작동하는 서비스는 여전히 비용을 발생시킬 수 있습니다. 이벤트가 많고 재탐색 비용이 크다면 조건 평가 수만 줄여서는 충분하지 않습니다.

## 오늘 얻어갈 것

순찰 중인 적이 플레이어를 보고도 계속 걷는다면 먼저 시야 감지가 올바른지 확인하고, 그 다음 현재 행동을 중단할 수 있는지 확인해 보세요. 조건이 참이라는 사실과 이미 실행 중인 태스크가 중단되는 것은 서로 다른 사건입니다.

Unreal의 기본 AI Debugging에서는 플레이 중 아포스트로피 키를 누르고 숫자패드 2로 행동 트리와 Blackboard를, 숫자패드 4로 감지 정보를 표시할 수 있습니다. 시야 키가 변한 프레임, 중단 요청 시점, 기존 태스크의 종료 시점, 새 태스크의 시작 시점을 구분해서 기록해 보세요. 성능을 비교할 때도 조건 평가 횟수와 실제 CPU 소요 시간, 중단 횟수를 따로 측정하는 것이 좋습니다.

## 출처

- [Epic Games — Behavior Tree Overview, UE 5.9](https://dev.epicgames.com/documentation/en-us/unreal-engine/behavior-tree-in-unreal-engine---overview), 이벤트 중심 실행과 조건 관찰.
- [Epic Games — Behavior Tree Quick Start Guide, UE 5.9](https://dev.epicgames.com/documentation/en-us/unreal-engine/behavior-tree-in-unreal-engine---quick-start-guide), 추격과 순찰 분기의 Both 설정.
- [Epic Games — Behavior Tree Node Reference: Decorators, UE 4.27](https://dev.epicgames.com/documentation/en-us/unreal-engine/behavior-tree-node-reference-decorators?application_version=4.27), 관찰 알림과 중단 범위.
- [Epic Games — UBTTask_BlueprintBase, UE 5.5](https://dev.epicgames.com/documentation/unreal-engine/API/Runtime/AIModule/BehaviorTree/Tasks/UBTTask_BlueprintBase?application_version=5.5), 중단 결과와 비동기 중단 완료.
- [Epic Games — AI Debugging, UE 5.9](https://dev.epicgames.com/documentation/en-us/unreal-engine/ai-debugging-in-unreal-engine), 행동 트리·블랙보드·감지 디버깅.

공식 문서는 2026-12-04 확인했습니다.
