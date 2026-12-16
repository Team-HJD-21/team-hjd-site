# 경로는 비어 있는데 왜 두 캐릭터가 서로 부딪힐까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## 길을 찾는 것과 서로 비켜 가는 것은 다릅니다

좁지 않은 광장에서 두 NPC가 서로 반대쪽 목적지를 향해 달려옵니다. 두 캐릭터 모두 NavMesh 위에서 유효한 경로를 찾았지만, 경로가 겹치는 순간 서로 부딪히거나 멈춰 버립니다. 길을 정확하게 찾았는데도 왜 이런 일이 생길까요?

경로 탐색(Pathfinding)은 이동 가능한 공간에서 목적지까지의 경로를 선택합니다. 반면 국소 회피(Local Avoidance)는 주변에서 움직이는 다른 캐릭터와 부딪히지 않도록 지금의 이동 속도를 조정합니다. 앞서 살펴본 깔때기 알고리즘이 통로 안에서 경로를 정리하는 기술이라면, 오늘은 그 경로를 따라 움직이는 캐릭터끼리의 문제를 다룹니다. 경로가 유효하다는 사실은 미래의 같은 위치를 두 캐릭터가 동시에 차지하지 않는다는 뜻이 아닙니다.

## 상대 속도로 미래의 간격을 계산합니다

캐릭터를 평면 위의 원으로 단순화하겠습니다. A와 B의 중심 위치를 pA, pB, 속도를 vA, vB라고 두면 상대 위치는 p = pB - pA, 상대 속도(Relative Velocity)는 w = vB - vA입니다. 두 속도가 일정하다고 가정할 때 t초 후 B의 A에 대한 상대 위치는 p + w × t입니다. 두 원의 반지름 합 R보다 중심 사이 거리가 작아지면 겹칩니다.

미래를 무한히 예측할 필요는 없습니다. 시간 지평(Time Horizon) T를 정하고 0초부터 T초 사이의 가장 가까운 순간을 계산해 보겠습니다. 거리 제곱을 최소화하는 순간은 다음과 같습니다.

$$
t_{min}=\operatorname{clamp}\left(-\frac{p\cdot w}{w\cdot w},0,T\right)
$$

거리 제곱을 전개하면 p·p + 2t(p·w) + t²(w·w)입니다. t에 대해 미분한 값이 0이 되는 시간을 구한 뒤 예측 구간 안으로 제한하면 위 식이 나옵니다. 상대 속도가 0이면 분모가 0이므로 현재 거리만 확인합니다. 이 계산은 두 원이 등속으로 이동한다는 가정 아래의 기하학적 검사입니다. 접촉까지 피하고 싶다면 최소 거리가 R 이하인 경우를 위험으로 분류할 수 있습니다.

## 두 캐릭터가 마주 달리는 2초를 살펴봅니다

A는 (0, 0)m에서 (2, 0)m/s로, B는 (6, 0)m에서 (-1, 0)m/s로 움직인다고 가정하겠습니다. 두 반지름은 각각 0.5m이고 T는 2초입니다. p는 (6, 0), w는 (-3, 0)이므로 가장 가까운 순간은 2초, 중심 간 거리는 0m입니다. 실제로 처음 접촉하는 시점은 간격 6m에서 반지름 합 1m를 뺀 5m를 상대 속력 3m/s로 나눈 약 1.67초입니다.

이번에는 A만 속도를 (2, 1)m/s로 바꾸고 B는 그대로 움직이는 후보를 검사해 보겠습니다. w는 (-3, -1), 내적 p·w는 -18, w·w는 10이므로 가장 가까운 순간은 1.8초입니다. 그때 상대 위치는 (0.6, -1.8)m, 거리 제곱은 3.6m²입니다. 중심 간 거리는 약 1.90m로 반지름 합보다 큽니다.

| A의 후보 속도 (m/s) | 최근접 시점 (s) | 최소 거리 (m) | 접촉 포함 위험 |
|---|---:|---:|---|
| (2, 0) | 2.0 | 0.00 | 있음 |
| (2, 1) | 1.8 | 1.90 | 없음 |

![두 원의 직선 이동과 A의 측면 이동을 비교한 그림. 기존 이동은 2초에 중심이 겹치고 수정 후보는 1.8초에 중심 거리가 약 1.90미터입니다.](assets/relative-approach.svg)

*직접 제작한 개념도. 좌표와 거리의 비율을 맞춘 등속 이동 예시이며 실제 Godot 실행 캡처가 아닙니다. 수정 후보는 회피 알고리즘의 출력이 아니라 직접 선택해 검사한 속도입니다.*

다만 새 속력은 약 2.24m/s입니다. A의 최대 속력이 2m/s라면 그대로 적용할 수 없습니다. 회피 방향뿐 아니라 속력 제한, 가속도, 벽과의 충돌도 만족해야 합니다. 이 예제에서는 후보의 안전 여부만 계산하며 실제로 어느 속도를 고르는지는 아직 결정하지 않았습니다.

## 후보 속도를 검사하는 작은 함수

아래는 엔진에 의존하지 않는 C++17 참조 구현입니다. 최소 거리 제곱을 반환해 제곱근 없이 접촉 여부를 판단할 수 있습니다. 입력은 유한한 값과 음수가 아닌 예측 시간이라고 가정합니다.

```cpp
#include <algorithm>
#include <cassert>
#include <cmath>

struct Vec2 { double x, y; };
double Dot(Vec2 a, Vec2 b) {
    return a.x*b.x + a.y*b.y;
}

double MinDistanceSq(Vec2 p, Vec2 w, double horizon) {
    const double speedSq = Dot(w, w);
    const double t = speedSq > 0.0
        ? std::clamp(-Dot(p, w) / speedSq, 0.0, horizon)
        : 0.0;
    const Vec2 q{p.x + w.x*t, p.y + w.y*t};
    return Dot(q, q);
}

int main() {
    assert(MinDistanceSq({6,0}, {-3,0}, 2) == 0);
    assert(std::abs(MinDistanceSq({6,0}, {-3,-1}, 2)
                    - 3.6) < 1e-9);
    assert(MinDistanceSq({6,0}, {0,0}, 2) == 36);
    assert(MinDistanceSq({6,0}, {3,0}, 2) == 36);
    assert(MinDistanceSq({6,0}, {-3,0}, 1) == 9);
}
```

R이 1m라면 결과가 1 이하인지 확인합니다. 실제 구현에서는 좌표 스케일에 맞는 허용 오차도 정해야 합니다. 코드는 두 원의 등속 이동에 대한 검사이며 다수 에이전트의 회피 해결기 자체는 아닙니다. 같은 계산을 독립적으로 검산했지만 C++ 컴파일은 수행하지 않았습니다.

## 속도 공간에서 회피 방향을 고릅니다

속도 장애물(Velocity Obstacle)은 일정한 예측 시간 안에 충돌하게 되는 상대 속도들의 집합입니다. 상대 위치가 같아도 상대 속도가 다르면 미래의 충돌 여부가 달라집니다. 따라서 공간상의 장애물을 피해 경로를 다시 찾는 대신, 충돌을 일으키는 속도들을 제외하고 목표 방향과 가까운 속도를 선택할 수 있습니다.

하지만 상대 캐릭터도 동시에 속도를 바꾼다면 한쪽만 회피한다고 가정하는 방식은 불필요하게 크게 움직이거나 서로의 결정을 반복해서 방해할 수 있습니다. 2011년 van den Berg 등의 [Reciprocal n-body collision avoidance](https://gamma-web.iacs.umd.edu/ORCA/)는 최적 상호 충돌 회피(Optimal Reciprocal Collision Avoidance, ORCA)를 설명합니다. 기본적인 쌍별 모델에서는 상대 속도를 안전한 경계로 옮기는 데 필요한 수정량을 두 에이전트가 절반씩 부담합니다. 이웃마다 얻은 허용 반평면과 최대 속력 영역에서 희망 속도에 가까운 값을 찾는 문제로 바뀝니다. 실제 ORCA는 여러 이웃의 제약을 함께 처리하며, 앞의 후보 검사 함수만으로 구현되지는 않습니다.

논문의 충돌 회피 조건에는 모델과 속도 선택에 관한 가정이 있습니다. 게임에서 가속도가 제한되거나 한쪽 캐릭터가 회피에 참여하지 않거나, 주변에 빈 공간이 부족하면 같은 결과를 보장할 수 없습니다.

## Godot에서는 희망 속도와 실제 이동을 나눕니다

Godot 4.5의 [NavigationAgent2D](https://docs.godotengine.org/en/4.5/classes/class_navigationagent2d.html)는 RVO 기반 회피를 지원합니다. 경로를 따라가려는 희망 속도를 전달하고 회피 결과인 safe_velocity를 받아 캐릭터를 이동시킵니다. 회피 에이전트는 이동 주체 자체가 아닙니다.

다음은 CharacterBody2D에 부착하는 실제 Godot 4.5 GDScript 부분 예제입니다. 자식 NavigationAgent2D, 동기화된 내비게이션 맵, 유효한 목표 및 충돌 모양이 설정되어 있다고 가정합니다. 목표는 이동 명령이 바뀔 때 별도로 설정하고 매 프레임 다시 지정하지 않습니다. 2D 좌표 단위는 프로젝트의 픽셀 기준이며 위 미터 예제와 직접 동일하지 않습니다.

```gdscript
extends CharacterBody2D

@onready var agent: NavigationAgent2D = $NavigationAgent2D
@export var speed := 100.0

func _ready() -> void:
    agent.max_speed = speed
    agent.avoidance_enabled = true
    agent.velocity_computed.connect(_apply_safe_velocity)

func _physics_process(_delta: float) -> void:
    if NavigationServer2D.map_get_iteration_id(
            agent.get_navigation_map()) == 0:
        return
    var desired := Vector2.ZERO
    if not agent.is_navigation_finished():
        desired = global_position.direction_to(
            agent.get_next_path_position()) * speed
    agent.set_velocity(desired)

func _apply_safe_velocity(safe_velocity: Vector2) -> void:
    velocity = safe_velocity
    move_and_slide()
```

이는 [Godot 4.5 NavigationAgents 사용법](https://docs.godotengine.org/en/4.5/tutorials/navigation/navigation_using_navigationagents.html)의 호출 흐름을 따라 작성했습니다. 회피가 활성화된 이 예제에서는 콜백에서만 이동하므로 같은 물리 프레임에 희망 속도와 회피 속도로 이중 이동하지 않습니다. 실제 에디터 실행은 수행하지 않았습니다. 목적지에 도착해 정지 희망 속도를 넘겨도 주변 에이전트 회피 때문에 이동할 수 있으므로 정지 정책은 게임에 맞게 따로 설계해야 합니다.

radius는 회피용 몸체 크기이고 neighbor_distance와 max_neighbors는 고려할 주변 에이전트의 범위를 조절합니다. time_horizon_agents가 커지면 더 먼 미래부터 회피하려 하지만 허용 속도가 줄어들 수 있습니다. 주변 탐색 범위나 이웃 수를 지나치게 줄이면 필요한 에이전트가 빠질 수 있습니다. 회피 공간은 물리 충돌이나 NavMesh 경계와 자동으로 동일해지지 않으므로 벽과의 충돌, 경로 이탈, 실제 이동 속도를 함께 확인해야 합니다.

## 오늘 얻어갈 것

경로가 비어 있어도 다른 캐릭터가 같은 시간에 같은 위치를 차지할 수 있습니다. 이번 예제에서는 상대 위치와 상대 속도로 2초 이내 최소 간격을 계산했고, A의 후보를 바꾸자 0m에서 약 1.90m로 늘어났습니다. 경로 탐색, 희망 속도, 국소 회피, 물리 이동은 서로 다른 책임입니다.

디버그 화면에서 경로, 희망 속도, 회피 후 속도, 실제 변위를 다른 색으로 그려 보세요. 좁은 입구와 넓은 광장에서 각각 이웃 수, 최소 간격, 정지 시간 및 내비게이션 처리 CPU 비용을 비교하면 경로 문제와 회피 문제를 나눌 수 있습니다. 회피를 모든 NPC에 무조건 활성화하기보다 필요한 곳에서 실제 비용과 움직임을 측정해 선택하는 편이 좋습니다.

## 출처

- [Jur van den Berg 외 — Optimal Reciprocal Collision Avoidance](https://gamma-web.iacs.umd.edu/ORCA/), 원저자 프로젝트 및 2011년 논문 정보, 쌍별 책임 분담과 속도 선택.
- [RVO2 공식 공개 구현](https://github.com/snape/RVO2), ORCA의 C++ 구현과 시뮬레이션 인터페이스.
- [Godot 4.5 — Using NavigationAgents](https://docs.godotengine.org/en/4.5/tutorials/navigation/navigation_using_navigationagents.html), 경로 추적과 회피 신호 사용.
- [Godot 4.5 — NavigationAgent2D](https://docs.godotengine.org/en/4.5/classes/class_navigationagent2d.html), 회피 관련 속성 및 실험적 API 표기.

자료 확인일: 2026-12-16. 등속 원 모델의 수치는 독립 검산했으며 엔진 실행 및 CPU 성능 측정은 하지 않았습니다.
