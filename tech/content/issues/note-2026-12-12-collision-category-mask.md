# 플레이어가 적과 충돌하도록 설정했는데 왜 그대로 통과할까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## 한쪽의 설정만으로는 부족할 수 있습니다

탑다운 게임에서 플레이어와 적, 벽, 아이템을 배치했습니다. 플레이어는 적과 벽에 막히고 아이템을 통과하면서 획득할 수 있어야 합니다. 플레이어의 충돌 설정에 적을 추가했는데 정작 적을 통과합니다. 두 물체의 형상이 실제로 겹치고 있음에도 왜 그럴까요?

**충돌 필터링(Collision Filtering)**은 기하학적인 충돌 검사와 별도로, 어떤 물체의 쌍이 물리적 상호작용의 후보가 될 수 있는지 정하는 과정입니다. 물리 엔진에서 모든 물체가 모든 물체와 상호작용할 필요는 없습니다. 예를 들어 아이템과 아이템 사이의 접촉은 게임의 의도에 따라 무시할 수 있지요.

오늘은 Box2D의 양방향 비트 마스크 규칙을 작은 예제로 살펴보겠습니다. 다른 엔진은 다른 규칙을 채택할 수 있으므로 이 규칙을 모든 물리 API에 그대로 적용해서는 안 됩니다.

## 내가 누구인지와 누구를 허용하는지를 나눕니다

**카테고리(Category)**는 형상이 속한 종류를 나타냅니다. **마스크(Mask)**는 상호작용을 허용할 상대 종류의 집합입니다. 이 집합을 정수의 각 비트로 저장하면 한 번의 비트 AND 연산으로 공통 원소의 존재를 검사할 수 있습니다.

예제에서는 네 가지 종류를 사용하겠습니다. 표의 이진수는 읽기 편하도록 하위 4비트만 표시합니다.

| 종류 | 카테고리 | 허용할 종류 | 마스크 |
| --- | ---: | --- | ---: |
| 플레이어 P | 0001 | 적, 아이템, 벽 | 1110 |
| 적 E | 0010 | 플레이어, 벽 | 1001 |
| 아이템 I | 0100 | 플레이어 | 0001 |
| 벽 W | 1000 | 플레이어, 적 | 0011 |

마스크는 비트 OR로 합칩니다. 플레이어의 마스크는 2 OR 4 OR 8, 즉 14입니다. 카테고리와 마스크는 서로 다른 의미의 값이므로 혼동하지 않도록 별도의 변수로 유지하는 편이 좋습니다.

[Box2D 공식 Simulation 문서](https://box2d.org/documentation/md_simulation.html)의 필터링 규칙은 A의 카테고리와 B의 마스크를 교차해서 비교하고, B의 카테고리와 A의 마스크도 비교합니다. 일반 카테고리·마스크 판정에서 두 비교 결과가 모두 0이 아니어야 통과합니다.

## 적의 마스크 하나를 잘못 설정해 보겠습니다

플레이어의 마스크는 그대로 1110으로 두고 적의 마스크를 실수로 1000(벽만 허용)으로 바꿨다고 가정하겠습니다.

첫 번째 검사에서 적의 카테고리 0010과 플레이어의 마스크 1110을 AND하면 0010입니다. 플레이어는 적을 허용합니다. 하지만 플레이어의 카테고리 0001과 적의 마스크 1000을 AND하면 0000입니다. 적은 플레이어를 허용하지 않습니다.

![플레이어와 적의 카테고리와 상대 마스크를 교차 비교해 실패한 경우와 적의 마스크를 1001로 수정한 경우를 나타낸 도식](assets/mask-handshake.svg)

*직접 제작한 개념도입니다. 하위 4비트만 표시했으며 두 결과가 모두 0이 아닌 경우에만 카테고리·마스크 검사를 통과합니다. 근거: [Box2D Simulation](https://box2d.org/documentation/md_simulation.html).*

| 검사 | 잘못된 설정 | 수정한 설정 |
| --- | --- | --- |
| 적 카테고리 AND 플레이어 마스크 | 0010 | 0010 |
| 플레이어 카테고리 AND 적 마스크 | 0000 | 0001 |
| 필터 판정 | 거부 | 통과 |

적의 마스크에 플레이어 비트 0001을 추가하면 1001이 됩니다. 이제 두 방향 모두 0이 아닙니다.

여기서 통과는 충돌 확정이 아니라 **이 필터가 쌍을 제외하지 않았다는 뜻**입니다. 몸체 유형, 같은 몸체에 속한 형상인지, 조인트 설정, 실제 형상의 위치와 접촉 여부 등의 다른 조건이 남아 있습니다.

## C++17로 규칙을 검사합니다

다음은 엔진 없이 실행할 수 있는 참조 코드입니다. 64비트 부호 없는 정수를 사용하고 카테고리·마스크 검사 및 그룹 예외만 구현합니다. Box2D의 충돌 시스템 전체를 재현하는 코드는 아닙니다.

```cpp
#include <cassert>
#include <cstdint>

using Bits = std::uint64_t;
constexpr Bits P = Bits{1} << 0;
constexpr Bits E = Bits{1} << 1;
constexpr Bits I = Bits{1} << 2;
constexpr Bits W = Bits{1} << 3;

struct Filter {
    Bits category;
    Bits mask;
    int group = 0;
};

bool allowsPair(const Filter& a, const Filter& b) {
    if (a.group != 0 && a.group == b.group)
        return a.group > 0;
    const bool aAccepts = (a.mask & b.category) != 0;
    const bool bAccepts = (b.mask & a.category) != 0;
    return aAccepts && bAccepts;
}

int main() {
    const Filter player{P, E | I | W};
    const Filter wrongEnemy{E, W};
    const Filter enemy{E, P | W};
    const Filter item{I, P};
    const Filter wall{W, P | E};

    assert(!allowsPair(player, wrongEnemy));
    assert(allowsPair(player, enemy));
    assert(allowsPair(enemy, player));
    assert(allowsPair(player, item));
    assert(allowsPair(enemy, wall));
    assert(!allowsPair(enemy, item));
    assert(!allowsPair(item, wall));
    assert(!allowsPair({P, W, -7}, {W, P, -7}));
    assert(allowsPair({P, 0, 7}, {E, 0, 7}));
    assert(!allowsPair({P, 0, 7}, {E, 0, 8}));
}
```

처음 일곱 검사는 표의 마스크와 잘못된 설정을 확인합니다. 양방향 조건을 AND로 결합하므로 입력 순서를 바꿔도 결과가 같습니다.

마지막 세 검사는 **충돌 그룹(Collision Group)**의 예외 규칙입니다. Box2D에서 같은 0이 아닌 그룹을 가진 두 형상은 카테고리·마스크보다 그룹 규칙이 우선합니다. 음수 그룹은 서로 거부하고 양수 그룹은 필터 수준에서 서로 허용합니다. 다른 그룹 번호라면 일반 마스크 검사로 돌아갑니다. 예를 들어 래그돌마다 서로 다른 음수 그룹을 부여하면 같은 래그돌 내부의 충돌을 제외할 수 있습니다. 양수 그룹도 몸체 유형 같은 다른 엔진 조건까지 무시한다는 의미는 아닙니다.

## 실제 엔진에서는 감지와 물리 반응도 구분합니다

Box2D 3.1은 2025년 4월 발표됐으며 이전의 16비트 필터에서 64비트 카테고리와 마스크로 확장됐습니다. [3.1 릴리스 노트](https://box2d.org/documentation/md_release__notes__v310.html)를 확인해 보세요. 아래는 공식 Shape API의 실제 C 호출을 이용한 부분 예제입니다. 형상 생성과 월드 스텝은 생략했습니다.

```c
b2Filter filter = b2Shape_GetFilter(enemyShape);
filter.categoryBits = 0x0002;
filter.maskBits = 0x0009;
filter.groupIndex = 0;
b2Shape_SetFilter(enemyShape, filter);
```

실행 중 마스크를 변경할 수 있지만, [Shape API](https://box2d.org/documentation/group__shape.html)는 필터 변경이 기존 접촉의 제거와 관련된 비용을 일으킬 수 있으며 새 접촉은 다음 월드 스텝에서 생성된다고 설명합니다. 따라서 매 프레임 모든 형상의 필터를 다시 설정하는 것보다 실제 정책이 바뀔 때만 수정하는 편이 적절합니다. 예를 들어 무적 상태에서 데미지만 막을 것이라면 물리 접촉까지 끊을지 먼저 결정해야 합니다. 물리적 밀어내기는 유지하고 피해만 무시하는 설계도 가능합니다.

아이템 획득은 별도의 문제입니다. 플레이어와 아이템의 필터는 통과하도록 두되 아이템 형상은 센서(Sensor), 즉 겹침을 감지하되 물리적인 접촉 반응을 만들지 않는 형상으로 구성할 수 있습니다. Box2D 3.1에서 센서 시스템은 일반 접촉 시스템과 독립적으로 개선됐습니다. 센서 이벤트가 필요한 형상에는 해당 이벤트 설정도 확인해야 합니다. 마스크에서 아이템을 빼 버리면 겹침 감지까지 제외될 수 있으므로 감지와 반응을 혼동하지 않는 것이 중요합니다. [Box2D 3.1 발표](https://box2d.org/posts/2025/04/box2d-3.1/)와 Simulation 문서의 Sensors 절을 참고하세요.

## 오늘 얻어갈 것

플레이어가 적을 허용했는데도 그대로 통과한 것은 적의 마스크가 플레이어를 거부했기 때문입니다. Box2D의 일반 필터에서는 한 방향의 AND 결과가 아니라 교차한 두 AND 결과를 모두 확인합니다. 그룹 예외와 다른 물리 조건도 별도로 고려해야 합니다.

디버그 로그에는 두 형상의 카테고리·마스크·그룹 번호와 각 AND 결과를 함께 출력해 보세요. 필터를 통과했는데도 물리 반응이 없다면 몸체 종류, 센서 여부, 형상 위치, 월드 스텝과 이벤트 설정을 순서대로 확인합니다. 프로파일러에서는 필터 변경 전후의 물리 스텝 시간과 접촉 생성·제거 횟수를 같은 장면에서 비교해 보세요. 비트 연산 자체가 싸다는 사실만으로 전체 물리 비용이 얼마나 줄어드는지 결론 내릴 수는 없습니다.

## 출처

- [Erin Catto, Box2D 3.1 (2025-04-19)](https://box2d.org/posts/2025/04/box2d-3.1/) — 센서 시스템 변경.
- [Box2D v3.1 Release Notes](https://box2d.org/documentation/md_release__notes__v310.html) — 64비트 카테고리·마스크.
- [Box2D Simulation](https://box2d.org/documentation/md_simulation.html) — 교차 필터와 그룹 규칙, 센서와 접촉 조건. 2026-12-12 확인.
- [Box2D Shape API](https://box2d.org/documentation/group__shape.html) — 필터 변경 비용, 센서 이벤트 설정. 2026-12-12 확인.
