# 패킷 번호가 0으로 돌아왔는데 왜 최신 위치를 버릴까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## 18분 동안 잘 움직이던 캐릭터가 멈췄습니다

친구와 멀티플레이 게임을 테스트하고 있습니다. 서버가 보내는 위치 상태마다 16비트 번호를 붙이고, 클라이언트는 이전에 적용한 번호보다 큰 패킷만 받아들입니다. 초당 60개씩 상태를 보내다가 어느 순간 상대 캐릭터가 움직이지 않습니다. 네트워크 캡처에는 패킷이 여전히 도착하고 있는데 왜 최신 위치를 버릴까요?

오늘의 예제는 이 문제를 패킷 번호 네 개로 좁혀 보겠습니다. 패킷마다 독립적으로 해석 가능한 완전한 위치 상태를 보낸다고 가정합니다. 실제 엔진의 전송 헤더를 그대로 재현한 것이 아닙니다.

## 번호는 직선이 아니라 순환합니다

**순번(Sequence Number)**은 송신자가 데이터의 순서를 구별하려고 부여하는 번호입니다. 도착 시각 자체가 전송 순서를 보장하지 않으므로 수신자가 최신 상태를 골라낼 때 유용합니다. Glenn Fiedler의 2008년 [UDP 기반 게임 네트워킹 해설](https://gafferongames.com/post/reliability_ordering_and_congestion_avoidance_over_udp/)에서도 번호를 줄여 보낼 때 발생하는 순환 문제를 다룹니다.

16비트 부호 없는 정수로 표현할 수 있는 값은 0부터 65535까지입니다. 따라서 65535를 넘으면 다시 0으로 돌아옵니다. 이를 **순환(Wraparound)**이라고 부릅니다.

초당 60개를 정확히 보낸다는 가정에서 65536번의 증가에는 65536 / 60 = 약 1092.27초, 즉 18분 12.27초가 걸립니다. 시작 번호가 0이고 계속 같은 주기로 보내는 경우의 계산이며 실제 게임의 장애 발생 시각을 측정한 결과는 아닙니다.

예제에서 송신 순서가 65534, 65535, 0, 1인데, 번호 0인 패킷은 네트워크 지연으로 마지막에 도착합니다. 수신 순서는 65534, 65535, 1, 0입니다. 단순히 숫자가 큰 것만 선택하면 65535에서 멈추겠지요. 하지만 실제 최신 위치는 1번입니다.

![송신 순번 65534, 65535, 0, 1과 도착 순번 65534, 65535, 1, 0을 비교한 그림](assets/sequence-wrap.svg)

*직접 제작한 개념도. 번호 0이 1보다 늦게 도착한 예제이며 실제 네트워크 캡처가 아닙니다.*

## 순환 거리를 계산해 보겠습니다

기준 번호를 b, 새로 도착한 번호를 a라고 하겠습니다. 두 번호 사이의 전방 거리를 65536으로 나눈 나머지로 계산합니다. 음수가 나올 수 있는 일반 정수 뺄셈 대신 결과를 0부터 65535 사이로 되돌리는 연산입니다.

`d = (a - b) mod 65536`

전방 거리가 0이면 같은 번호이고, 1부터 32767이면 새 번호로 해석합니다. 32769부터 65535이면 반대 방향으로 가는 편이 더 가깝기 때문에 이전 번호로 해석합니다. 정확히 32768이면 어느 쪽이 앞인지 정하지 않습니다.

이 규칙은 [RFC 1982](https://www.rfc-editor.org/info/rfc1982/)(1996년 8월)의 일련번호 산술(Serial Number Arithmetic)에 대응합니다. 원래 DNS 일련번호를 위해 정의된 규칙이지만, 오늘의 유한 순번 비교에도 적용할 수 있습니다.

| 도착 번호 a | 마지막 적용 번호 b | 전방 거리 d | 판단 |
|---:|---:|---:|---|
| 65535 | 65534 | 1 | 최신 |
| 1 | 65535 | 2 | 최신 |
| 0 | 1 | 65535 | 과거 |
| 1 | 1 | 0 | 같은 번호 |
| 32769 | 1 | 32768 | 모호 |

첫 패킷 65534는 비교할 이전 기록이 없으므로 초기 기준으로 등록합니다. 이어서 65535는 거리 1, 1은 거리 2이므로 차례로 적용합니다. 마지막으로 0이 도착하면 1보다 앞선 과거 상태로 판단해 위치를 되돌리지 않습니다.

**반 범위(Half Range)**를 넘어선 차이가 실제로 일어난다면 이 규칙만으로는 최신 여부를 알 수 없습니다. 예를 들어 번호 1과 32769는 원 둘레의 양쪽으로 똑같이 32768칸 떨어져 있습니다. 송신자가 한 바퀴를 더 돌았는지도 16비트 번호만으로는 알 수 없습니다.

## C++에서 비교 함수를 만들기

다음은 C++17 참조 코드입니다. 수신 번호와 마지막 번호의 차이를 먼저 부호 없는 32비트 연산으로 구한 뒤, 16비트로 변환합니다. 결과는 65536을 법으로 하는 나머지와 같습니다. 음수를 만드는 signed 형 변환이나 구현별 정수 크기에 의존하지 않습니다.

```cpp
#include <cstdint>
#include <cassert>
#include <iostream>

enum class Order { Same, Newer, Older, Ambiguous };

Order compare(std::uint16_t incoming, std::uint16_t latest) {
    const auto d = static_cast<std::uint16_t>(
        static_cast<std::uint32_t>(incoming) - latest);
    if (d == 0) return Order::Same;
    if (d == 32768u) return Order::Ambiguous;
    return d < 32768u ? Order::Newer : Order::Older;
}

int main() {
    assert(compare(65535, 65534) == Order::Newer);
    assert(compare(0, 65535) == Order::Newer);
    assert(compare(1, 65535) == Order::Newer);
    assert(compare(65535, 1) == Order::Older);
    assert(compare(1, 1) == Order::Same);
    assert(compare(32769, 1) == Order::Ambiguous);
    assert(compare(1, 32769) == Order::Ambiguous);
    for (std::uint32_t b = 0; b < 65536u; ++b) {
        auto base = static_cast<std::uint16_t>(b);
        auto next = static_cast<std::uint16_t>(b + 1u);
        assert(compare(next, base) == Order::Newer);
        assert(compare(base, next) == Order::Older);
    }
    std::cout << "7 cases + 131072 adjacency checks passed\n";
}
```

이 코드의 7개 경계 사례와 전체 65536개 번호의 양방향 인접 비교를 컴파일 후 실행해 검증했습니다. 구현의 대상은 번호 비교이며 네트워크 전체의 신뢰성이나 보안은 검증하지 않습니다.

실제 수신기에서는 연결이 시작됐을 때 기준이 아직 없는 상태를 따로 표현합니다. 패킷 헤더의 범위와 세션, 길이 등을 먼저 검증한 뒤, 최신이라고 판정한 정상 패킷의 상태를 적용하고 마지막 번호를 갱신합니다. 같은 번호는 중복으로, 모호한 번호는 별도 오류 또는 재동기화 대상으로 분류할 수 있습니다.

이 예제의 과거 패킷 폐기는 완전한 위치 상태에 한정합니다. 다른 패킷에 의존하는 델타 상태나 반드시 전달해야 하는 아이템 획득 이벤트에 그대로 사용하면 데이터가 사라질 수 있습니다. 이 경우에는 수신 기록, 기준 상태, 신뢰성 있는 메시지 전달을 별도로 관리해야 합니다.

## 비교 함수뿐 아니라 전송 범위도 설계해야 합니다

순번 비교는 전체 번호에 대해 일반적인 정렬 순서를 제공하지 않습니다. 예를 들어 0보다 20000이 최신이고, 20000보다 40000이 최신이지만, 40000보다 0도 최신이라고 판정됩니다. 그러므로 이 함수를 그대로 모든 패킷에 대한 정렬 비교자로 사용하지 않습니다. 한 기준을 중심으로 유효 범위를 제한하거나 충분히 큰 논리적 번호로 복원하는 접근이 필요합니다.

**전송 윈도(Send Window)**는 아직 수신 확인(Acknowledgement, ACK)이 되지 않은 채 전송 중인 번호 범위를 제한하는 장치입니다. 실제 시스템에서는 송신 범위뿐 아니라 수신자가 기억할 수 있는 과거 번호, 장시간 지연과 세션 재시작까지 고려해야 합니다. 미확인 번호 수만 제한한다고 오래 지연된 이전 세션의 패킷이 저절로 구분되는 것은 아닙니다.

Unreal Engine 5.8 공식 API의 `TSequenceNumber`는 순환 증가 연산과 반 범위 안에서만 유효한 차이 계산을 제공합니다. 헤더는 `Net/Util/SequenceNumber.h`입니다. `FNetPacketNotify::CanSend()` 문서도 미확인 순번이 최대 전송 윈도를 넘으면 순환을 판별하기 어려워지므로 추가 전송을 막아야 한다고 설명합니다. 오늘 코드는 개념을 설명하기 위한 독립 모델이며, UE의 실제 패킷 번호 비트 수나 내부 구현을 동일하다고 주장하지 않습니다.

16비트 대신 32비트를 사용하면 한 필드당 2바이트가 늘어납니다. 초당 60패킷이라면 한 방향에서 초당 120바이트가 추가되는 계산입니다. 그만큼 순환 주기가 길어지지만, 번호의 유한 범위와 세션 구분 문제가 사라지는 것은 아닙니다. 게임의 전송률, 패킷 크기, 최대 지연, 연결 복구 요구를 함께 고려해야 합니다.

## 오늘 얻어갈 것

패킷 번호가 0으로 돌아왔다고 과거 상태가 된 것이 아닙니다. 16비트 번호의 실제 의미는 순환 거리와 유효 범위 안에서 결정됩니다. 오늘의 예제에서는 65535에서 1로의 거리가 2이므로 최신 상태였고, 1 이후 늦게 온 0은 과거였습니다.

네트워크 코드의 테스트에서는 순번을 65534부터 시작시켜 순환 직전과 직후, 역순 도착, 중복, 정확히 반 범위인 번호를 재현해 보세요. 클라이언트 로그에는 수신 번호와 마지막 적용 번호, 모듈러 거리, 적용 여부 및 이유를 기록하면 좋습니다. Unreal의 Networking Insights Packet Overview에서는 패킷 순번과 송수신 시각, 전달 여부를 확인할 수 있습니다. 사용자 정의 위치 적용 판단은 별도의 게임 로그와 대조하세요.

## 출처

- [R. Elz, R. Bush — RFC 1982: Serial Number Arithmetic](https://www.rfc-editor.org/info/rfc1982/), 1996년 8월, 유한 순번의 연산과 반 범위에서의 비교 정의.
- [Glenn Fiedler — Reliability and Congestion Avoidance over UDP](https://gafferongames.com/post/reliability_ordering_and_congestion_avoidance_over_udp/), 2008년 10월 20일, 게임 패킷 번호와 순환 문제.
- [Epic Games — Unreal Engine 5.8 TSequenceNumber](https://dev.epicgames.com/documentation/unreal-engine/API/Runtime/Engine/TSequenceNumber?application_version=5.8), 순환 증가, 반 범위 내 비교와 차이.
- [Epic Games — Unreal Engine 5.8 FNetPacketNotify](https://dev.epicgames.com/documentation/unreal-engine/API/Runtime/Engine/FNetPacketNotify?application_version=5.8), 전송 윈도와 수신 순번 관리.
- [Epic Games — Networking Insights](https://dev.epicgames.com/documentation/unreal-engine/networking-insights-in-unreal-engine), Packet Overview의 순번과 송수신 정보.

자료는 2026-12-09 확인했습니다. Unreal 에디터의 실제 네트워크 실행은 수행하지 않았습니다.
