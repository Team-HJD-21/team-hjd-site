# 좌표의 소수점을 줄였는데 왜 네트워크 전송량은 그대로일까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## 소수점을 두 자리로 잘랐는데

멀티플레이 게임에서 적 200명의 위치를 초당 20번 전송하고 있습니다. 소수점 아래 두 자리만 남기면 패킷이 작아질 것 같아서 좌표를 반올림했습니다. 그런데 네트워크 프로파일러에서 위치 필드가 여전히 8바이트입니다. 왜 그럴까요?

값의 정밀도와 전송 형식의 크기는 서로 다른 문제입니다. 32비트 float를 그대로 두 개 직렬화한다면 값이 12.34이든 12.344이든 위치 필드는 64비트입니다. 실제 전송 크기를 줄이려면 게임에서 필요한 범위와 정밀도를 먼저 정해야 합니다.

## 연속적인 좌표를 정수 격자로 옮기기

양자화(Quantization)는 연속적인 값 또는 더 많은 표현값을 제한된 단계로 대응시키는 과정입니다. 위치를 센티미터 단위로 구분해도 충분한 2D 게임을 가정해 보겠습니다. 각 축의 좌표는 미터 단위로 0 이상 655.35 이하입니다. 좌표의 기준점과 범위는 송신자와 수신자가 미리 합의했습니다.

격자 간격을 $s=0.01$m, 최솟값을 0으로 설정합니다. 가장 가까운 정수 격자 번호를 선택한 뒤 수신자는 그 번호에 간격을 다시 곱합니다.

$$
q=\operatorname{round}(x/s),\qquad \hat{x}=q s
$$

정수 번호는 0부터 65535까지입니다. 65536개의 표현값이므로 축 하나에 정확히 16비트면 충분합니다. 범위 안에서 이상적인 최근접 반올림의 축별 오차는 최대 0.005m입니다. 두 축을 합친 유클리드 거리 오차의 상한은 약 0.00707m입니다. 부동소수점 구현의 아주 작은 수치 오차는 별도입니다.

| 축 | 원래 좌표 | 정수 번호 | 복원 좌표 | 복원값 − 원래 값 |
|---|---:|---:|---:|---:|
| X | 12.344m | 1234 | 12.34m | -4mm |
| Y | 45.678m | 4568 | 45.68m | +2mm |

![원래 좌표 12.344m가 12.34m 격자로 대응되고 32비트 두 축 대신 16비트 두 축을 전송하는 도식](assets/position-grid.svg)

*직접 만든 개념도입니다. 격자 간격 1cm, X축 오차 -4mm를 가정한 계산이며 실제 네트워크 캡처가 아닙니다.*

범위를 두 배로 넓히면서 같은 비트 수를 유지하면 격자 간격도 약 두 배가 됩니다. 반대로 오차를 그대로 유지하려면 표현값을 더 확보해야 합니다. [Glenn Fiedler의 Snapshot Compression (2015년 1월 4일)](https://new.gafferongames.com/post/snapshot_compression/)에서도 시뮬레이션 공간의 축마다 범위와 필요한 정밀도를 정하고 비트 수를 줄이는 접근을 설명합니다. 이 글의 2D 예제는 그 원리를 설명하는 별도 모형입니다.

## 비트 예산은 얼마나 달라질까요?

여기서는 두 축을 각각 32비트 float로 보내던 고정 길이 프로토콜과 비교합니다. 객체 식별자, 패킷 헤더, 타임스탬프와 다른 상태는 제외합니다. 모든 적의 위치를 매번 전송한다는 가정입니다.

| 위치 형식 | 객체 하나 | 200개 × 초당 20회 |
|---|---:|---:|
| 32비트 float 두 개 | 8바이트 | 32000 B/s |
| 16비트 정수 두 개 | 4바이트 | 16000 B/s |

위치 필드만 놓고 보면 50% 감소입니다. 전체 트래픽이 절반이 된다는 뜻은 아닙니다. 전송 객체 수와 갱신 빈도, 실제 프로토콜의 헤더와 다른 필드, 패킷 분할 및 델타 압축이 전체 크기를 결정합니다.

## C++17로 전송 형식까지 정의하기

다음은 실제 C++17 참조 코드입니다. 두 축을 16비트 정수로 변환한 뒤 명시적인 리틀 엔디언(Little Endian) 바이트 순서로 기록합니다. 구조체 메모리를 그대로 전송하면 패딩과 플랫폼의 바이트 순서에 영향을 받을 수 있으므로 배열의 각 바이트를 직접 채웁니다.

범위 밖 좌표를 조용히 잘라내지 않고 거부하는 정책입니다. 좌표가 유효하지 않으면 송신자는 더 넓은 표현이나 새 기준점이 필요한지 판단해야 합니다.

```cpp
#include <array>
#include <cstdint>
#include <cmath>
#include <optional>
#include <cassert>

using Bytes = std::array<std::uint8_t, 4>;

std::optional<std::uint16_t> encodeAxis(double x) {
    if (!std::isfinite(x) || x < 0.0 || x > 655.35)
        return std::nullopt;
    return static_cast<std::uint16_t>(
        std::lround(x * 100.0));
}

std::optional<Bytes> encode(double x, double y) {
    auto a = encodeAxis(x);
    auto b = encodeAxis(y);
    if (!a || !b) return std::nullopt;
    return Bytes{
        static_cast<std::uint8_t>(*a & 255u),
        static_cast<std::uint8_t>(*a >> 8),
        static_cast<std::uint8_t>(*b & 255u),
        static_cast<std::uint8_t>(*b >> 8)
    };
}
```

수신자는 길이가 정확히 4바이트인지 먼저 검사한 후 아래 함수에 전달합니다. 고정 길이 배열이라는 타입만으로 실제 네트워크 입력 길이 검사가 자동으로 이뤄지는 것은 아닙니다.

```cpp
std::array<double, 2> decode(const Bytes& bytes) {
    auto axis = [&](int i) {
        unsigned q = unsigned(bytes[i])
                   | (unsigned(bytes[i + 1]) << 8);
        return q / 100.0;
    };
    return {axis(0), axis(2)};
}

int main() {
    auto packet = encode(12.344, 45.678);
    assert(packet);
    assert((*packet == Bytes{210, 4, 216, 17}));
    auto p = decode(*packet);
    assert(std::abs(p[0] - 12.34) < 1e-9);
    assert(std::abs(p[1] - 45.68) < 1e-9);
    assert(encodeAxis(0.0).value() == 0);
    assert(encodeAxis(655.35).value() == 65535);
    assert(!encodeAxis(-0.01));
    assert(!encodeAxis(655.36));
}
```

정수 1234는 16진수 04D2, 4568은 11D8입니다. 따라서 바이트 배열에는 D2 04 D8 11 순서로 기록됩니다. 수신자가 같은 순서와 격자 간격을 사용해야 좌표가 정확히 복원됩니다. 프로토콜 버전이나 기준점이 다르면 올바른 바이트도 잘못된 위치로 해석될 수 있습니다.

## Unreal Engine의 네트워크용 벡터와 비교하기

Unreal Engine 5.8의 공식 API 문서에는 [FVector_NetQuantize10](https://dev.epicgames.com/documentation/unreal-engine/API/Runtime/Engine/FVector_NetQuantize10?application_version=5.8)과 [FVector_NetQuantize100](https://dev.epicgames.com/documentation/unreal-engine/API/Runtime/Engine/FVector_NetQuantize100?application_version=5.8)이 있습니다. 각각 소수점 한 자리와 두 자리의 정밀도를 제공하며, 문서가 명시한 컴포넌트당 최대 비트 수는 24와 30입니다. 실제 타입은 네트워크 직렬화를 위한 NetSerialize를 제공합니다.

이 타입의 메모리 크기와 실제 네트워크 비트 수는 같은 개념이 아닙니다. 문서의 최대 비트 수 역시 모든 패킷에서 정확히 같은 크기를 쓴다는 뜻이 아닙니다. 위의 4바이트 예제는 Unreal의 인코딩을 복제한 것이 아니라 고정 범위의 자체 프로토콜입니다. 엔진 좌표 단위와 게임의 허용 오차를 대조해서 타입을 선택해야 합니다.

월드가 예제 범위를 벗어난다면 더 넓은 정수를 쓰거나 영역 ID와 영역 내부 좌표를 함께 보낼 수 있습니다. 영역이 바뀌는 순간에는 양쪽이 같은 기준점을 사용하도록 식별 정보를 관리해야 합니다. 이 정보에 드는 비용도 포함해서 비교하세요.

작은 움직임이 격자 한 칸보다 작으면 여러 갱신에서 같은 정수 좌표를 보낼 수 있습니다. 표시 위치는 스냅숏 보간으로 완화할 수 있지만 잃은 정보를 되살릴 수는 없습니다. 델타 압축과 함께 사용할 때는 원래 float가 아니라 전송할 정수 표현을 비교하면 같은 격자에 머무르는 움직임을 불필요하게 보내지 않을 수 있습니다. 반면 권위 물리나 정밀한 상호작용에 필요한 좌표까지 이 정밀도로 낮춰도 되는지는 별개의 결정입니다.

## 오늘 얻어갈 것

소수점을 줄였는데 패킷이 그대로인 이유는 숫자의 값만 바뀌었고 직렬화 형식은 그대로이기 때문입니다. 필요한 월드 범위와 최대 허용 오차를 정한 다음 표현값의 개수와 비트 수를 결정해야 합니다.

코드에서는 양자화 경계, 잘못된 입력, 수신 길이, 기준점 및 바이트 순서를 검사해 보세요. 네트워크 프로파일러에서는 위치 필드 비트 수, 실제 전송 객체 수, 패킷의 전체 바이트 수를 함께 측정합니다. 움직임의 시각적 계단 현상과 상호작용 오차도 확인해 필요한 정밀도와 전송 비용 사이의 균형을 찾는 것이 핵심입니다.

## 출처

- [Glenn Fiedler — Snapshot Compression, 2015년 1월 4일](https://new.gafferongames.com/post/snapshot_compression/): 범위 제한과 위치 양자화 사례.
- [Epic Games — Unreal Engine 5.8, FVector_NetQuantize10](https://dev.epicgames.com/documentation/unreal-engine/API/Runtime/Engine/FVector_NetQuantize10?application_version=5.8): 네트워크 벡터 타입과 정밀도.
- [Epic Games — Unreal Engine 5.8, FVector_NetQuantize100](https://dev.epicgames.com/documentation/unreal-engine/API/Runtime/Engine/FVector_NetQuantize100?application_version=5.8): 네트워크 벡터 타입과 정밀도.

2026년 12월 31일 확인한 자료를 바탕으로 구성했습니다. 수치와 그림은 설명을 위한 자체 모형입니다.
