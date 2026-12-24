# 적 하나를 지웠는데 왜 다음 적은 Update를 건너뛸까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## 체력이 0인 적을 즉시 삭제했습니다

웨이브 디펜스 게임에서 적의 목록을 순회하며 체력과 이동을 갱신합니다. 체력이 0이 된 적은 그 자리에서 배열에서 삭제합니다. 그런데 두 적이 연달아 죽으면 하나가 남아 있거나, 살아 있는 적이 한 틱 동안 움직이지 않습니다. 삭제한 적은 한 명인데 왜 다음 적의 갱신까지 사라질까요?

이 문제는 적의 AI보다 컨테이너의 구조가 바뀌는 시점에서 시작합니다. 오늘은 C++17의 `std::vector`로 작은 예제를 만들어 보고, 여러 시스템이 같은 월드를 읽는 Unity ECS의 변경 지연 방식까지 연결하겠습니다.

## 삭제하면 뒤의 데이터가 이동합니다

동적 배열(Dynamic Array)은 연속된 메모리에 원소를 저장하고 필요에 따라 크기를 바꾸는 자료구조입니다. `std::vector`의 중간 원소를 지우면 남은 원소들이 앞쪽으로 이동합니다. 삭제 지점 이후에 확보했던 반복자(Iterator)와 참조가 더 이상 유효하지 않은 것을 반복자 무효화(Iterator Invalidation)라고 합니다. [C++ 공개 표준 작업 초안의 vector.modifiers](https://eel.is/c++draft/vector.modifiers)는 삭제 위치와 그 이후의 반복자 및 참조가 무효화된다고 규정합니다.

반복자 대신 정수 인덱스를 사용하더라도 문제가 생길 수 있습니다. 다음은 버그를 설명하기 위한 의사 코드입니다.

```text
for i = 0; i < enemies.size; i++:
    update(enemies[i])
    if enemies[i].dead:
        erase_at(i)
```

적 A, B, C, D가 있고 이번 틱에 B와 C가 모두 죽는다고 가정합니다. A를 처리한 다음 B를 처리하면 인덱스 1이 삭제되고 C가 인덱스 1로 이동합니다. 하지만 반복문의 다음 인덱스는 2입니다. 따라서 D를 처리하고 C는 이번 틱에 방문하지 않습니다.

![A B C D에서 B를 삭제하면 C가 1번으로 이동하지만 인덱스는 2번 D를 가리키는 흐름과, 전체 순회 뒤 B C를 제거하는 흐름 비교.](assets/deferred-removal.svg)

*직접 만든 개념도입니다. 위쪽은 즉시 삭제 후 인덱스를 증가시킨 경우, 아래쪽은 원래 네 적을 방문한 뒤 일괄 삭제한 경우입니다.*

이는 위 코드에 한정하면 범위를 벗어난 접근 없이도 발생하는 논리 오류입니다. 반면 범위 기반 for 문에서 vector를 삭제하고 무효화된 반복자를 계속 사용하면 정의되지 않은 동작(Undefined Behavior)이 될 수 있습니다. 메모리 재할당이 없더라도 안전하지 않습니다.

## 한 번에 정리하면 이동량도 달라집니다

즉시 삭제해야 한다면 `it = enemies.erase(it)`로 반환된 다음 반복자를 이어서 사용하고, 삭제하지 않았을 때만 반복자를 증가시키면 됩니다. 단, update가 자체적으로 컨테이너를 변경하지 않는다는 전제가 필요합니다.

순서가 중요한 배열에서 매번 중간 삭제를 하면 뒤쪽의 모든 원소를 반복해서 이동시킬 수 있습니다. 이번 예제에서 B와 C를 순서대로 지우면 B를 지울 때 C와 D가 한 칸씩, C를 지울 때 D가 한 칸 이동합니다. 즉 생존 원소를 포함한 이동 대입이 총 3회 필요합니다.

대안은 먼저 모든 적을 갱신하고, 죽은 적을 표시한 뒤 한 번에 생존 원소를 앞쪽에 모으는 압축(Compaction)입니다. A는 원래 위치에 두고 D를 B의 자리로 한 번 옮긴 뒤 뒤쪽 두 원소를 제거합니다.

| 방법 | 방문 순서 | 최종 배열 | 이 예제의 이동 대입 |
|---|---|---|---:|
| 인덱스 즉시 삭제 (버그) | A, B, D | A, C, D | 2회 |
| 안전한 반복자 즉시 삭제 | A, B, C, D | A, D | 3회 |
| 생존 원소 압축 | A, B, C, D | A, D | 1회 |

이 횟수는 네 개의 작은 원소를 대상으로 한 알고리즘 계산이지 실제 프레임 시간 측정값이 아닙니다. n개 원소의 앞부분에서 k개를 하나씩 지우면 이동 비용이 최악의 경우 O(nk)가 됩니다. 한 번의 안정적인 압축은 원래 n개를 순회하고 생존 원소를 최대 한 번씩 이동시키므로 O(n)입니다. 순서가 필요 없다면 마지막 원소를 삭제 위치로 옮기고 pop_back 하는 방법도 있지만, 순서와 인덱스의 의미가 달라집니다.

## C++17에서 갱신과 제거를 분리하기

다음은 실제 C++17 코드입니다. 적마다 독립적으로 HP가 변하는 간단한 시뮬레이션이며, 콜백이 적 목록 자체를 수정하지 않는다는 계약을 둡니다. 갱신은 기존 원소만 대상으로 하고 생성과 삭제는 별도 단계로 처리합니다.

```cpp
#include <algorithm>
#include <cassert>
#include <vector>

struct Enemy {
    char id;
    int hp;
    int damage;
    int ticks = 0;
};

void tick(std::vector<Enemy>& enemies,
          std::vector<char>& visited)
{
    // 1. 구조를 바꾸지 않고 기존 원소를 모두 갱신합니다.
    for (Enemy& e : enemies) {
        ++e.ticks;
        e.hp -= e.damage;
        visited.push_back(e.id);
    }

    // 2. 생존 원소의 상대 순서를 유지하며 앞쪽에 모읍니다.
    auto newEnd = std::remove_if(
        enemies.begin(), enemies.end(),
        [](const Enemy& e) { return e.hp <= 0; });

    // 3. 논리적 끝 뒤의 원소를 실제로 제거합니다.
    enemies.erase(newEnd, enemies.end());
}

int main()
{
    std::vector<Enemy> enemies{
        {'A', 10, 1}, {'B', 1, 1},
        {'C', 2, 2}, {'D', 10, 1}
    };
    std::vector<char> visited;
    tick(enemies, visited);
    assert((visited == std::vector<char>{'A','B','C','D'}));
    assert(enemies.size() == 2);
    assert(enemies[0].id == 'A' && enemies[1].id == 'D');
    assert(enemies[0].ticks == 1 && enemies[1].ticks == 1);
}
```

`std::remove_if`는 vector의 크기를 변경하지 않습니다. 조건에 맞지 않는 원소를 앞으로 옮기고 새로운 논리적 끝을 반환합니다. [표준 작업 초안의 alg.remove](https://eel.is/c++draft/alg.remove)는 남은 원소의 상대 순서가 보존되고, 논리적 끝 뒤의 원소는 유효하지만 구체적인 값이 보장되지 않는다고 설명합니다. 그래서 반드시 `erase`까지 호출해야 합니다. C++20에서는 같은 목적에 `std::erase_if`를 쓸 수도 있습니다.

이 예제에서 `visited`는 검사 목적의 별도 배열입니다. 실제 게임에서는 갱신 목록 내부의 참조를 다른 시스템이 보관하지 않도록 하고, 압축 후에도 적을 찾으려면 안정적인 ID를 사용해야 합니다. 배열 인덱스는 영구적인 적 ID가 아닙니다.

## 여러 시스템이 같은 데이터를 읽는다면

실제 게임은 이동뿐 아니라 AI, 물리, 렌더링 등 여러 단계에서 적을 참조합니다. 한 시스템이 적을 없애는 순간 다른 시스템의 데이터 접근이 무효화된다면, 단순한 순회 버그보다 큰 문제가 됩니다.

Unity Entities 1.0.11에서 엔티티 생성·삭제나 컴포넌트 추가·삭제처럼 데이터 배치를 바꾸는 작업을 구조적 변경(Structural Change)이라고 합니다. [공식 구조적 변경 문서](https://docs.unity.cn/Packages/com.unity.entities%401.0/manual/concepts-structural-changes.html)는 이러한 변경이 직접적인 컴포넌트 참조를 무효화하고 작업들의 완료를 기다리는 동기화 지점(Sync Point)을 만든다고 설명합니다.

엔티티 명령 버퍼(Entity Command Buffer, ECB)는 변경 요청을 기록하고 지정된 시점에 재생(Playback)하는 방식입니다. 아래는 Entities 1.0 계열에서 이미 유효한 엔티티와 ECB가 주어졌을 때 사용할 수 있는 실제 API 호출 예입니다. 완전한 시스템이나 Job 코드는 아닙니다.

```csharp
using Unity.Entities;

public static class DeathCommands
{
    public static void RecordDeath(
        EntityCommandBuffer ecb, Entity entity)
    {
        ecb.DestroyEntity(entity);
    }
}
```

이 호출로 당장 엔티티가 사라지는 것은 아닙니다. 기록을 마친 뒤 ECB를 소유한 시스템이 적절한 시점에 재생합니다. 예를 들어 EndSimulationEntityCommandBufferSystem을 사용할 수 있습니다. 여러 Job에서 명령을 기록한다면 ParallelWriter와 의존성을 설정해야 합니다. [Entities 1.0.11 공식 ECB 문서](https://docs.unity.cn/Packages/com.unity.entities%401.0/manual/systems-entity-command-buffers.html) 및 [자동 재생 문서](https://docs.unity.cn/Packages/com.unity.entities%401.0/manual/systems-entity-command-buffer-automatic-playback.html)를 참고할 수 있습니다.

C++의 압축과 ECS의 명령 버퍼는 구현이 같지 않습니다. 전자는 한 배열의 생존 원소를 이동하고, 후자는 엔티티의 여러 종류의 구조적 변경을 지정된 실행 경계에 모읍니다. 공통점은 읽는 동안 구조를 바꾸지 않고 변경 시점을 명시한다는 데 있습니다.

지연에는 대가가 있습니다. 이번 틱에 사망 처리된 적을 이후 시스템이 공격 대상으로 다시 선택하지 않도록 논리적 사망 상태를 즉시 표시하고, 실제 제거는 합의된 경계에서 해야 합니다. 명령을 모으는 메모리와 재생 비용도 발생합니다. 동일한 대상의 중복 삭제나 순서에 민감한 명령은 기록하는 쪽에서 정책을 정해야 합니다. 여러 Job을 묶는다고 모든 동기화가 사라지는 것도 아닙니다.

## 오늘 얻어갈 것

다음 적이 Update를 건너뛴 이유는 B를 삭제한 순간 C가 앞으로 이동했는데 반복문의 인덱스까지 전진했기 때문입니다. 작은 단일 컨테이너에서는 삭제 반환 반복자를 사용하는 방법이 충분할 수 있고, 여러 적을 한꺼번에 제거한다면 갱신과 압축을 분리하는 편이 이동량을 줄일 수 있습니다. ECS처럼 여러 시스템이 공유하는 데이터에서는 구조적 변경 시점을 명확히 잡는 것이 더 중요합니다.

실제 코드에서는 연속으로 죽는 적, 첫 번째와 마지막 적의 사망, 전원 사망, 아무도 죽지 않는 경우를 검사해 보세요. 기존 엔티티의 틱당 방문 횟수와 제거 후 생존 ID를 기록하면 이 문제를 쉽게 재현할 수 있습니다. Unity Profiler에서는 ECB 재생 시스템과 그 앞의 Job 완료 대기 구간을 확인하고, 변경량이 큰 프레임과 작은 프레임을 비교합니다. 실제 비용은 컴포넌트 구성과 변경량에 따라 달라지므로 배열 예제의 이동 횟수를 엔진 성능 수치로 해석하지 않습니다.

## 출처

- [C++ 공개 표준 작업 초안 — vector.modifiers](https://eel.is/c++draft/vector.modifiers)
- [C++ 공개 표준 작업 초안 — alg.remove](https://eel.is/c++draft/alg.remove)
- [Unity Entities 1.0.11 — Structural changes concepts](https://docs.unity.cn/Packages/com.unity.entities%401.0/manual/concepts-structural-changes.html)
- [Unity Entities 1.0.11 — Entity command buffer overview](https://docs.unity.cn/Packages/com.unity.entities%401.0/manual/systems-entity-command-buffers.html)
- [Unity Entities 1.0.11 — Automatic play back and disposal of entity command buffers](https://docs.unity.cn/Packages/com.unity.entities%401.0/manual/systems-entity-command-buffer-automatic-playback.html)
