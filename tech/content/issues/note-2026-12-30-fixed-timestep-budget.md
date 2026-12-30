# 한 프레임이 길어졌는데 왜 다음 프레임은 더 길어질까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## 끊김이 다음 끊김을 부르는 순간

적이 한꺼번에 나타나면서 프레임 하나가 80ms 걸렸습니다. 다음 프레임에는 물리 갱신이 네 번 연속 실행되고, 그다음에는 다섯 번 실행됩니다. 최초의 스파이크가 끝났는데도 화면은 점점 더 끊깁니다. 왜 밀린 물리 계산을 따라잡으려는 행동이 오히려 지연을 키울까요?

## 시뮬레이션 시간과 실제 시간

고정 시간 간격(Fixed Timestep)은 시뮬레이션을 일정한 길이의 시간 조각으로 전진시키는 방식입니다. 예를 들어 한 스텝이 20ms라면 게임 시간 1초에 50회의 갱신이 필요합니다. 실제 렌더링 프레임 간격은 일정하지 않으므로 스텝을 실행할 때마다 소비한 시간을 누적기(Accumulator)에서 빼는 구조를 사용할 수 있습니다.

한 프레임에 실제로 흘러간 시간만큼 누적기에 더한 뒤, 누적기가 20ms 이상인 동안 20ms짜리 스텝을 반복합니다. 20ms보다 작은 나머지는 다음 프레임으로 넘깁니다. [Glenn Fiedler의 Fix Your Timestep! (2004년 6월 10일)](https://new.gafferongames.com/post/fix_your_timestep/)에서 소개하는 고정 시간 간격 누적 방식입니다. 고정 간격은 적분에 사용하는 시간 단위를 일정하게 유지하지만, 스텝 하나의 실제 계산 시간을 제한하지는 않습니다.

시뮬레이션상 20ms를 전진하는 데 실제 CPU 시간이 24ms 필요하다면 어떨까요? 계산하는 동안 현실 시간은 계속 흐릅니다. 이미 밀린 계산을 처리하고 나니 더 많은 계산이 쌓입니다. 이를 죽음의 나선(Spiral of Death)이라고 부릅니다.

## 80ms에서 시작하는 작은 모형

단일 스레드에서 물리와 나머지 프레임 작업을 순서대로 실행한다고 가정하겠습니다. 스텝 간격은 20ms, 스텝당 실제 비용은 24ms, 렌더링을 포함한 나머지 작업은 매 프레임 4ms입니다. 이 수치는 실제 엔진 측정값이 아니라 원리를 설명하기 위한 가정입니다.

최초 프레임의 지연으로 누적기에 80ms가 들어왔습니다. 첫 프레임은 네 스텝을 실행하여 80ms를 시뮬레이션하지만 실제로는 100ms를 소비합니다. 다음 프레임은 그 100ms를 입력받아 다섯 스텝을 실행하고 124ms가 걸립니다. 세 번째 프레임은 여섯 스텝을 처리하고 4ms를 남깁니다. 실제로는 148ms가 흐르므로 다음 프레임의 누적기는 152ms입니다.

| 프레임 | 시작 누적기 | 실행 스텝 | 실제 비용 | 남은 누적기 |
|---|---:|---:|---:|---:|
| 1 | 80ms | 4 | 100ms | 0ms |
| 2 | 100ms | 5 | 124ms | 0ms |
| 3 | 124ms | 6 | 148ms | 4ms |

![20ms 스텝의 실제 비용이 24ms일 때 무제한 추격의 누적기 80, 100, 124, 152ms와 스텝 두 개 제한 모형을 비교한 도식.](assets/timestep-budget.svg)

*직접 만든 개념도입니다. 20ms 스텝, 스텝당 24ms의 실제 비용, 프레임당 기타 비용 4ms를 가정한 계산이며 실제 엔진의 프로파일러 캡처가 아닙니다.*

누적기를 $A_k$, 스텝 간격을 $h$, 실제 스텝 비용을 $c$, 기타 프레임 비용을 $r$이라고 부르면 무제한 추격에서 다음 관계가 성립합니다.

$$
n_k=\lfloor A_k/h\rfloor,\qquad
A_{k+1}=A_k-n_k h+n_k c+r
$$

따라서 누적기의 변화량은 $n_k(c-h)+r$입니다. 이 예제는 $c>h$이므로 스텝을 많이 실행할수록 차이가 커집니다. 반대로 스텝 비용이 12ms라면 80ms를 전진하는 데 48ms, 기타 작업을 더해 52ms가 걸립니다. 여유(Headroom)가 있으면 일시적으로 밀린 시간을 따라잡을 수 있습니다. 단, 실제 비용은 가변적이며 다른 작업의 시간도 확보해야 합니다.

## 스텝 수를 제한하면 무엇을 잃을까요?

한 프레임에서 최대 두 스텝만 실행하는 정책을 적용해 보겠습니다. 제한 뒤에도 20ms 이상의 미처리 시간이 남아 있다면 정수 스텝에 해당하는 시간을 버리고 20ms 미만의 나머지만 유지합니다.

첫 프레임은 80ms 중 40ms를 처리하고 40ms를 버립니다. 실제 프레임 비용은 52ms입니다. 다음 프레임은 누적기 52ms에서 두 스텝을 실행하고 12ms를 남깁니다. 세 번째 프레임은 64ms에서 두 스텝을 실행하고 20ms를 버린 뒤 4ms를 남깁니다.

| 프레임 | 시작 누적기 | 실행 스텝 | 버린 시간 | 남은 누적기 |
|---|---:|---:|---:|---:|
| 1 | 80ms | 2 | 40ms | 0ms |
| 2 | 52ms | 2 | 0ms | 12ms |
| 3 | 64ms | 2 | 20ms | 4ms |

프레임당 물리 비용은 모형에서 48ms로 제한되지만 여전히 60 FPS의 목표인 약 16.67ms를 충족하지 못합니다. 이 정책은 지연의 폭발을 막는 장치이지 성능을 개선하는 알고리즘이 아닙니다. 세 프레임 동안 버린 60ms만큼 시뮬레이션 시간도 현실에 비해 뒤처집니다.

밀린 시간을 버리지 않고 보존하는 정책은 게임 시간을 잃지 않지만 계속 과부하 상태라면 누적기가 커지고 화면 상태와 입력이 더 늦어질 수 있습니다. 어떤 시간을 버릴지 결정하는 것은 게임 규칙의 선택입니다. 네트워크 권위 시뮬레이션이나 롤백 게임에서는 임의로 틱을 버리면 동기화가 깨질 수 있으므로 서버 틱 및 입력 기록과 별도의 복구 정책을 설계해야 합니다.

## C++17에서 제한 정책을 명시하기

다음은 정수 밀리초를 사용하는 실제 C++17 참조 코드입니다. 물리 엔진이 아니라 스텝 수와 버린 시간을 계산하는 스케줄링 모형입니다. 실제 엔진에서는 콜백에서 물리 상태를 전진시키고 단조 시계(Monotonic Clock)로 프레임 간격을 측정합니다.

```cpp
#include <algorithm>
#include <cassert>

struct FixedBudget {
    static constexpr int step = 20;
    static constexpr int maxSteps = 2;
    int accumulator = 0;

    struct Result {
        int steps;
        int dropped;
        int remainder;
    };

    // elapsedMs는 음수가 아닌 작은 프레임 간격이라고 가정.
    Result advance(int elapsedMs) {
        accumulator += elapsedMs;
        int n = std::min(accumulator / step, maxSteps);
        accumulator -= n * step;

        // 미처리된 완전한 스텝은 버리고 부분 시간만 유지.
        int dropped = (accumulator / step) * step;
        accumulator -= dropped;
        return {n, dropped, accumulator};
    }
};
```

실제 스텝 실행은 반환된 횟수만큼 수행합니다. 아래는 같은 파일에 이어 붙일 수 있는 검사 코드입니다. 각 스텝의 실제 비용을 24ms, 그 외 비용을 4ms로 가정합니다.

```cpp
int main() {
    FixedBudget loop;
    auto a = loop.advance(80);
    assert(a.steps == 2 && a.dropped == 40
           && a.remainder == 0);

    auto b = loop.advance(a.steps * 24 + 4);
    assert(b.steps == 2 && b.dropped == 0
           && b.remainder == 12);

    auto c = loop.advance(b.steps * 24 + 4);
    assert(c.steps == 2 && c.dropped == 20
           && c.remainder == 4);

    FixedBudget normal;
    assert(normal.advance(19).steps == 0);
    auto boundary = normal.advance(1);
    assert(boundary.steps == 1 && boundary.remainder == 0);
}
```

실서비스에서는 긴 일시 중단, 정수 오버플로, 시간 배율, 입력 버퍼 및 상태 보간을 별도로 처리해야 합니다. 고정 스텝 자체만으로 네트워크 결정론이 보장되는 것도 아닙니다.

## Unity에서 확인할 지점

Unity 6.6 (6000.6)의 [Time.maximumDeltaTime](https://docs.unity.com/en-us/engine/6000.6/script-reference/unityengine/time/maximumdeltatime) 공식 문서는 느린 프레임 이후의 Time.deltaTime과 한 프레임의 MonoBehaviour.FixedUpdate 실행 수를 제한하는 역할을 설명합니다. 최대 간격을 고정 간격으로 나눈 값이 실행 횟수의 상한을 정하는 기준입니다.

예를 들어 고정 간격 0.02초, 최대 간격 0.04초라는 설정은 두 스텝 정도의 상한을 의도합니다. 이는 위 C++ 모형과 개념을 비교하기 위한 설정 예시이며 Unity 내부 누적기 구현을 복제한 것은 아닙니다. 실제 API 구문은 다음과 같습니다.

```csharp
Time.fixedDeltaTime = 0.02f;
Time.maximumDeltaTime = 0.04f;
```

프로젝트 전체의 게임 시간 진행과 물리 갱신에 영향을 주므로 그대로 복사해 적용하기보다는 목표 플랫폼에서 측정해 조정해야 합니다. 최대 간격을 낮추면 게임 내 시간이 현실 시간보다 느리게 진행될 수 있습니다. 실제 경과 시간을 기준으로 해야 하는 UI 타이머, 서버 시계, 입력 수집은 게임 시간과 구분하세요.

CPU Profiler의 Timeline에서 긴 프레임 앞뒤에 연속되는 FixedUpdate 및 물리 갱신을 찾아 횟수와 총비용을 확인합니다. 갱신 수가 늘어나는지, 갱신 한 번의 비용 자체가 늘어나는지, 다른 스레드 대기가 원인인지 구분해야 합니다. 예산을 조정한 후에는 충돌 정확도, 물리 보간, 실제 게임 시간의 변화까지 확인해 주세요.

## 오늘 얻어갈 것

한 프레임이 길어진 뒤 다음 프레임이 더 길어지는 이유는 누적된 시뮬레이션 시간이 추가 계산을 요구하고, 그 계산 자체가 다음 프레임의 지연을 만들기 때문입니다. 고정 스텝 간격과 실제 스텝 비용은 다른 값입니다.

코드에서는 프레임 경과 시간, 누적기, 스텝 횟수, 버린 시간을 분리하여 기록하세요. 프로파일러에서는 스텝당 실제 비용과 프레임당 실행 횟수를 함께 확인합니다. 먼저 충분한 계산 여유를 확보하고, 과부하에 대비한 상한과 시간 손실 정책을 게임의 규칙에 맞게 결정하는 것이 핵심입니다.

## 출처

- [Glenn Fiedler — Fix Your Timestep!, 2004년 6월 10일](https://new.gafferongames.com/post/fix_your_timestep/): 고정 스텝 누적기와 죽음의 나선, 계산 여유 및 스텝 제한.
- [Unity 6.6 — Time.maximumDeltaTime](https://docs.unity.com/en-us/engine/6000.6/script-reference/unityengine/time/maximumdeltatime): 프레임 시간 및 FixedUpdate 횟수 제한.
- [Unity 6.6 — Time project settings reference](https://docs.unity.com/en-us/engine/6000.6/manual/unity-editor/editor-settings-reference/comp-manager-group/class-time-manager): 고정 간격과 최대 허용 간격 설정.

2026년 12월 30일 확인한 자료를 바탕으로 구성했습니다. 수치와 그림은 설명을 위한 자체 모형입니다.
