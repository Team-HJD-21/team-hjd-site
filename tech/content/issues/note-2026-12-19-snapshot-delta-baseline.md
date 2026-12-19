# 패킷 하나를 잃었는데 왜 다음 위치도 복원하지 못할까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## 다음 패킷이 도착했는데 캐릭터는 멈춰 있습니다

멀티플레이 게임에서 서버가 다른 캐릭터의 위치를 계속 전송합니다. 데이터량을 줄이기 위해 직전에 보낸 위치와 달라진 부분만 보내도록 바꿨습니다. 그런데 중간 패킷 하나가 유실된 이후에는 다음 패킷이 정상적으로 도착해도 화면의 위치를 복구할 수 없습니다. 새 데이터가 왔는데 왜 적용하지 못할까요?

서버가 한 시점의 상태를 기록한 것을 스냅샷(Snapshot)이라고 합니다. **델타 압축(Delta Compression)**은 완전한 스냅샷을 매번 보내는 대신 서로 공유하는 기준 상태에서 바뀐 정보만 전송하는 방법입니다. 이때 기준 스냅샷을 베이스라인(Baseline)이라고 부릅니다. 압축률만큼 중요한 것은 수신자가 그 기준을 실제로 가지고 있느냐는 점입니다.

[Glenn Fiedler의 2015년 1월 4일 해설](https://gafferongames.com/post/snapshot_compression/)은 게임 스냅샷을 수신 확인된 기준에 맞춰 인코딩하는 방법을 소개합니다. 11월 17일 글에서는 이미 도착한 두 스냅샷 사이의 화면 위치를 만들었습니다. 오늘은 그보다 앞 단계인 스냅샷의 복원 자체에 집중하겠습니다.

## 직전에 보낸 상태와 직전에 확인된 상태

캐릭터의 상태가 네 개의 16비트 정수 x, y, hp, pose로 구성된 작은 프로토콜을 가정합니다. 좌표는 미리 정수화한 격자 단위이고 pose는 애니메이션 상태 번호입니다. 오늘은 정수화의 오차나 바이트 순서가 아니라 상태 의존성을 설명합니다.

| 스냅샷 번호 | x | y | hp | pose | 전달 상황 |
|---:|---:|---:|---:|---:|---|
| 100 | 10 | 20 | 100 | 0 | 수신 및 ACK 완료 |
| 101 | 11 | 20 | 100 | 0 | 유실 |
| 102 | 12 | 20 | 100 | 0 | 수신 |

수신 확인(Acknowledgement, ACK)은 상대가 어떤 정보를 받았다고 송신자에게 알려주는 메시지입니다. 이 예제에서는 단순 UDP 패킷 수신이 아니라 해당 스냅샷의 복원 및 기준 보관에 성공했다는 애플리케이션 수준의 확인으로 정의합니다.

102번을 만들 때 직전에 보낸 101번을 기준으로 삼으면 수신자는 101번을 가지고 있지 않습니다. 일부 필드를 절대값으로 보내더라도 나머지 필드의 값이 101번에서 변경됐는지 수신자는 알 수 없습니다. 누락된 기준을 현재 화면의 상태로 임의 대체해서는 안 됩니다.

반면 ACK가 돌아온 100번을 기준으로 102번을 다시 비교하면 x가 10에서 12로 바뀌었습니다. 102번의 헤더에 기준 번호 100을 넣고 x의 새 값 12를 보내면 101번 없이도 전체 상태를 복원할 수 있습니다.

![101번이 유실된 상황에서 102번의 기준을 101로 지정하면 복원 실패하고, 확인된 100을 지정하면 x가 12인 상태를 복원하는 그림.](assets/baseline-loss.svg)

*직접 만든 개념도입니다. 100, 101, 102는 가상 스냅샷 번호이며, 100번의 ACK가 이미 서버에 도착했다고 가정합니다.*

## 바뀐 필드를 어떻게 알려줄까요?

네 필드에 각각 1비트를 배정한 변경 마스크(Change Mask)를 사용합니다. 가장 낮은 비트부터 x, y, hp, pose 순서입니다. x만 변경됐으므로 마스크는 0001이고, 변경된 필드의 새 값 12만 뒤에 붙입니다. 이는 수치 차이인 +2를 보내는 방식과 달리 변경된 필드의 절대값을 보내는 델타 형식입니다.

전체 상태에는 현재 번호 2바이트, 형식 구분 1바이트, 네 필드 8바이트가 필요합니다. 델타 상태에는 현재 번호 2바이트, 형식 구분 1바이트, 기준 번호 2바이트, 마스크 1바이트와 변경된 필드당 2바이트가 필요합니다. 구조체의 메모리 크기가 아니라 가상 직렬화 규약의 필드 길이를 합한 값입니다.

| 변경 필드 수 | 전체 상태 | 델타 상태 |
|---:|---:|---:|
| 0 | 11 B | 6 B |
| 1 | 11 B | 8 B |
| 2 | 11 B | 10 B |
| 3 | 11 B | 12 B |
| 4 | 11 B | 14 B |

오늘의 102번은 11바이트 대신 8바이트를 보냅니다. 항상 델타가 이기는 것은 아닙니다. 필드가 세 개 이상 바뀌면 오히려 전체 상태가 더 작습니다. 실제 게임에서는 엔티티 식별자, 패킷 및 전송 헤더, 가변 길이 정수, 여러 객체의 묶음 처리까지 포함해 계산해야 합니다. 위 수치는 실제 트래픽 측정 결과가 아닙니다.

## C++17로 기준을 검사하고 복원하기

다음 코드는 이미 파싱한 델타의 의미를 설명하는 독립적인 C++17 모델입니다. 바이트 스트림의 파싱이나 송수신, 연결별 히스토리 제거는 구현하지 않습니다. 필드 순서가 일치하고 스냅샷 번호가 한 세션에서 재사용되지 않는 짧은 예제를 가정합니다.

```cpp
#include <array>
#include <cassert>
#include <cstdint>
#include <map>
#include <optional>
#include <vector>

using State = std::array<std::uint16_t, 4>;
using History = std::map<std::uint16_t, State>;

struct Delta {
    std::uint16_t base;
    std::uint8_t mask;
    std::vector<std::uint16_t> values;
};

Delta Encode(std::uint16_t baseId,
             const State& base, const State& next) {
    Delta d{baseId, 0, {}};
    for (unsigned i = 0; i < base.size(); ++i) {
        if (base[i] != next[i]) {
            d.mask |= std::uint8_t(1u << i);
            d.values.push_back(next[i]);
        }
    }
    return d;
}

std::optional<State> Decode(const History& history,
                            const Delta& d) {
    const auto it = history.find(d.base);
    if (it == history.end() || (d.mask & 0xF0u))
        return std::nullopt;

    State result = it->second;
    std::size_t n = 0;
    for (unsigned i = 0; i < result.size(); ++i) {
        if (d.mask & (1u << i)) {
            if (n == d.values.size())
                return std::nullopt;
            result[i] = d.values[n++];
        }
    }
    if (n != d.values.size()) return std::nullopt;
    return result;
}
```

복원은 현재 표시 중인 상태가 아니라 헤더에 지정된 기준을 복사하는 것으로 시작합니다. 그 위에 마스크 순서에 맞는 값만 덮어씁니다. 기준이 없거나 마스크 및 값 개수가 일치하지 않으면 결과를 내놓지 않습니다. 실제 파서는 길이, 엔티티 ID, 세션, 상태의 유효 범위와 스냅샷 순서도 검사해야 합니다.

```cpp
int main() {
    State s100{10, 20, 100, 0};
    State s101{11, 20, 100, 0};
    State s102{12, 20, 100, 0};
    History client{{100, s100}};

    assert(!Decode(client, Encode(101, s101, s102)));
    auto good = Encode(100, s100, s102);
    assert(good.mask == 1 && good.values.size() == 1);
    assert(Decode(client, good) == s102);

    assert(!Decode(client, Delta{100, 16, {}}));
    assert(!Decode(client, Delta{100, 1, {}}));
    assert(!Decode(client, Delta{100, 0, {12}}));

    client.emplace(102, *Decode(client, good));
    assert(Decode(client, Encode(102, s102, s102)) == s102);
}
```

송신자는 접속별로 ACK를 받은 기준 중 아직 유효한 것을 선택합니다. 예제의 형식이라면 델타 크기인 6 + 2 × 변경 필드 수가 11보다 작을 때만 델타를 선택하고, 그렇지 않으면 전체 상태를 보냅니다. 수신자는 복원이 성공한 뒤에만 새 스냅샷을 히스토리에 넣고 ACK할 수 있습니다. 디코딩 성공과 화면에 최신 상태로 적용하는 판단은 별도로 관리합니다.

## 기준 상태는 얼마나 오래 보관해야 할까요?

ACK가 돌아오려면 전송과 반환에 시간이 필요합니다. 왕복 지연(Round Trip Time, RTT)이 100ms이고 초당 20개 스냅샷을 만든다면 기준은 정상적인 경우에도 대략 두 전송 간격 전의 상태일 수 있습니다. 실제 ACK 전송 주기와 지터, 유실에 따라 더 오래된 기준이 사용될 수 있습니다. 오래된 상태와 비교할수록 변경 필드가 많아질 가능성이 있으므로 압축률도 달라집니다.

송신자와 수신자는 기준 번호뿐 아니라 기준을 보관할 범위를 프로토콜에서 합의해야 합니다. 이전에 ACK했다고 영원히 기억한다는 뜻은 아닙니다. 송신자가 보관 중인 최신 ACK 기준을 선택하더라도 수신자가 이미 제거했다면 복원은 실패할 수 있습니다. 히스토리의 유효 기간, ACK 갱신, 유실 또는 재정렬 처리와 전체 스냅샷으로의 복구 경로를 함께 설계해야 합니다. 오래된 번호가 다시 쓰이는 상황은 12월 9일 글에서 다룬 순번 순환 문제와 연결됩니다.

[Unity Netcode for Entities 1.4의 GhostSendSystem 설명](https://docs.unity.cn/Packages/com.unity.netcode%401.4/api/Unity.NetCode.html)은 클라이언트가 수신했다고 알려온 스냅샷을 기반으로 압축하며 여러 기준으로 예측 압축도 수행한다고 설명합니다. 1.9의 [GhostReceiveSystem](https://docs.unity.cn/Packages/com.unity.netcode%401.9/api/Unity.NetCode.GhostReceiveSystem.html)은 수신 스냅샷을 디코딩하고 히스토리에 추가하며 ACK 정보를 명령 스트림에 반영합니다. 같은 1.9 버전의 [NetworkSnapshotAck](https://docs.unity.cn/Packages/com.unity.netcode%401.9/api/Unity.NetCode.NetworkSnapshotAck.html)에는 수신 확인 여부를 조회하는 IsReceivedByRemote와 최근 스냅샷의 수신 마스크가 있습니다. 오늘의 네 필드 마스크는 이 엔진의 실제 직렬화 형식을 재현한 것이 아닙니다.

## 오늘 얻어갈 것

중간 패킷을 잃어버렸을 때 이후 위치까지 복구하지 못한 이유는 전송된 델타의 기준 상태가 수신자에게 없었기 때문입니다. 101번이 유실됐더라도 수신 확인된 100번을 기준으로 102번을 보내면 완전한 상태를 다시 만들 수 있습니다. 기준을 찾지 못했을 때는 현재 화면 좌표로 대체하지 않고 복원 실패와 재동기화 경로를 구분합니다.

네트워크 로그에 현재 스냅샷 번호, 기준 번호, ACK의 나이, 전체/델타 형식, 실제 전송 바이트, 기준 누락으로 인한 디코딩 실패 횟수를 남겨 보세요. 101번만 유실시키는 테스트와 ACK 자체를 지연시키는 테스트를 각각 재현하면 압축률과 복원 안정성을 분리해 관찰할 수 있습니다. 엔진에서 수신 히스토리와 ACK 상태도 함께 확인하면 좋겠습니다.

## 출처

- [Glenn Fiedler — Snapshot Compression](https://gafferongames.com/post/snapshot_compression/), 2015년 1월 4일: 수신 확인 기반 델타 기준과 첫 상태 전송.
- [Unity Netcode for Entities 1.4 — Unity.NetCode](https://docs.unity.cn/Packages/com.unity.netcode%401.4/api/Unity.NetCode.html): GhostSendSystem과 기준 기반 예측 압축.
- [Unity Netcode for Entities 1.9 — GhostReceiveSystem](https://docs.unity.cn/Packages/com.unity.netcode%401.9/api/Unity.NetCode.GhostReceiveSystem.html): 수신 스냅샷 디코딩과 히스토리.
- [Unity Netcode for Entities 1.9 — NetworkSnapshotAck](https://docs.unity.cn/Packages/com.unity.netcode%401.9/api/Unity.NetCode.NetworkSnapshotAck.html): ACK 상태와 수신 마스크.

자료 확인일: 2026-12-19. 수치와 코드는 설명용 독립 모델이며 Unity 실행 및 실제 네트워크 트래픽 측정은 수행하지 않았습니다.
