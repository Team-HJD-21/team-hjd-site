# 게임 스레드가 잠깐 멈췄는데 왜 소리까지 끊길까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## 사운드 믹서의 작은 잠금

게임에서 볼륨을 변경하거나 효과음을 시작하는 명령을 오디오 스레드로 전달하려고 합니다. 게임 스레드와 오디오 스레드가 공유하는 큐를 만들고 mutex로 보호했습니다. 평소에는 잘 작동하지만 복잡한 장면을 로드할 때 가끔 소리가 끊깁니다. 오디오 계산 자체는 가벼운데 왜 그럴까요?

오디오 콜백(Audio Callback)은 장치에 전달할 샘플이 필요할 때 오디오 라이브러리가 호출하는 함수입니다. 예를 들어 48kHz 장치에서 한 번에 256프레임을 공급한다면 한 블록의 재생 시간은 256 / 48,000 × 1,000, 약 5.33ms입니다. 실제 호출 시각과 여유 시간은 장치와 버퍼 설정에 따라 달라지지만, 이 계산은 왜 평균 처리량뿐 아니라 지연의 상한을 신경 써야 하는지 보여줍니다.

게임 스레드가 잠금을 획득한 직후 운영체제에 의해 중단되면, 오디오 스레드는 그 스레드가 다시 실행되어 잠금을 풀 때까지 기다릴 수 있습니다. 우선순위가 높은 작업이 낮은 작업 때문에 지연되는 현상을 우선순위 역전(Priority Inversion)이라고 부릅니다. [PortAudio V19의 콜백 작성 지침](https://portaudio.com/docs/v19-doxydocs/writing_a_callback.html)은 콜백 안에서 mutex, 메모리 할당, 파일 입출력 등 실행 시간이 예측하기 어려운 동작을 피하라고 설명합니다.

## 한 명만 쓰고 한 명만 읽는 큐

단일 생산자·단일 소비자(Single Producer Single Consumer, SPSC)는 정확히 한 실행 흐름만 데이터를 넣고 정확히 한 실행 흐름만 데이터를 꺼내는 구조입니다. 게임 스레드가 명령을 생산하고 오디오 스레드가 소비한다는 제약을 이용하면 두 스레드가 같은 인덱스를 수정할 필요가 없어집니다.

순환 버퍼(Ring Buffer)는 고정 크기 배열의 끝에 도달하면 다시 첫 칸으로 돌아가는 저장 구조입니다. 오늘 예제에서는 4칸 배열에 쓰기 인덱스 w와 읽기 인덱스 r을 두고, 빈 상태와 가득 찬 상태를 구분하기 위해 한 칸을 비워 둡니다. 실제 수용량은 3개입니다.

- r과 w가 같으면 비어 있습니다.
- w의 다음 위치가 r이면 가득 찼습니다.
- 생산자는 현재 w 위치에 기록하고 w를 한 칸 전진시킵니다. 소비자는 현재 r 위치를 읽고 r을 전진시킵니다.

| 동작 | r | w | 읽을 수 있는 명령 |
|---|---:|---:|---|
| 초기 상태 | 0 | 0 | 없음 |
| A, B, C 삽입 | 0 | 3 | A, B, C |
| D 삽입 시도 (실패) | 0 | 3 | A, B, C |
| A 소비 | 1 | 3 | B, C |
| D 삽입 | 1 | 0 | B, C, D |

![4칸 순환 버퍼에 A B C가 들어가 포화된 상태와 A를 소비한 다음 D를 3번 칸에 쓰고 w를 0으로 순환시킨 상태.](assets/spsc-ring.svg)

*직접 만든 개념도입니다. 인덱스와 명령 배치는 4칸 배열에서 한 칸을 비우는 오늘의 구현을 계산한 결과입니다.*

물리적으로 A가 저장되었던 0번 칸에 예전 데이터가 남아 있어도 이미 소비한 데이터입니다. 읽을 수 있는 구간은 r부터 w 직전까지이며 배열에 어떤 값이 남아 있는지로 판단하지 않습니다. D는 0번이 아니라 3번 칸에 기록되고, 그 뒤에 w가 0으로 바뀝니다.

## 인덱스만 atomic이면 충분할까요?

원자적 연산(Atomic Operation)은 다른 실행 흐름에서 관찰할 때 쪼개진 중간 상태가 없는 연산입니다. C++의 std::atomic으로 인덱스의 동시 접근을 처리할 수 있습니다. 그러나 인덱스가 원자적이라는 사실만으로 일반 배열에 기록한 명령까지 안전하게 읽을 수 있는 것은 아닙니다.

생산자가 슬롯에 명령을 쓴 뒤 w를 공개할 때 release 저장을 사용하고, 소비자가 w를 acquire 읽기로 확인하도록 하겠습니다. [C++ 작업 초안의 atomics.order](https://eel.is/c++draft/atomics.order)는 acquire가 같은 원자 객체의 release에서 유래한 값을 읽으면 두 연산 사이에 동기화 관계가 성립한다고 정의합니다. 앞선 일반 데이터 쓰기와 이후 일반 데이터 읽기가 선행 관계(Happens-before)로 연결됩니다.

반대 방향도 필요합니다. 소비자가 슬롯 읽기를 완료하고 r을 release로 갱신하면 생산자는 r을 acquire로 확인한 뒤 해당 공간을 재사용할 수 있습니다. 이 두 번째 동기화가 없다면 소비자가 아직 읽는 슬롯을 다시 쓰는 상황을 C++ 메모리 모델상 안전하게 배제할 수 없습니다.

| 방향 | 공개하는 쪽 | 확인하는 쪽 |
|---|---|---|
| 명령 전달 | w.store(release) | w.load(acquire) |
| 공간 반환 | r.store(release) | r.load(acquire) |

각 스레드가 자신만 수정하는 인덱스를 읽는 곳은 relaxed를 사용해도 됩니다. 상대방의 인덱스를 읽을 때는 명령 또는 공간의 소유권 이전을 확인해야 하므로 acquire를 사용합니다. 모든 인덱스 접근을 relaxed로 바꾸는 것은 이 일반 배열에 대한 동기화를 제거합니다. 이는 단순히 오래된 값이 보이는 문제가 아니라 데이터 경쟁(Data Race)으로 이어질 수 있습니다.

## C++17 명령 전달 구현

다음은 게임 스레드에서 볼륨 값과 같은 작은 수치 명령을 넘기는 독립적인 C++17 참조 구현입니다. 실제 PortAudio 소스의 복제가 아니며 한 칸을 비우는 별도의 알고리즘입니다. 배열의 크기는 2의 거듭제곱이고, 슬롯을 미리 초기화합니다.

```cpp
#include <array>
#include <atomic>
#include <cstdint>
#include <cstddef>

struct GainCommand {
    float gain;
};

template <std::uint32_t N>
class GainQueue {
    static_assert(N >= 2 && (N & (N - 1)) == 0);
    static_assert(
        std::atomic<std::uint32_t>::is_always_lock_free);

    std::array<GainCommand, N> slots{};
    alignas(64) std::atomic<std::uint32_t> write{0};
    alignas(64) std::atomic<std::uint32_t> read{0};

    static constexpr std::uint32_t next(
        std::uint32_t i) noexcept {
        return (i + 1u) & (N - 1u);
    }

public:
    // 게임 스레드에서만 호출합니다.
    bool try_push(GainCommand cmd) noexcept {
        const auto w = write.load(std::memory_order_relaxed);
        const auto n = next(w);
        if (n == read.load(std::memory_order_acquire))
            return false;

        slots[w] = cmd;
        write.store(n, std::memory_order_release);
        return true;
    }

    // 오디오 스레드에서만 호출합니다.
    bool try_pop(GainCommand& out) noexcept {
        const auto r = read.load(std::memory_order_relaxed);
        if (r == write.load(std::memory_order_acquire))
            return false;

        out = slots[r];
        read.store(next(r), std::memory_order_release);
        return true;
    }
};
```

next 함수의 비트 마스크는 4칸에서는 3입니다. 따라서 3번에서 1을 더하면 4가 되고, 4 & 3은 0입니다. 이 계산은 배열 크기가 2의 거듭제곱일 때만 나머지 연산을 대신할 수 있습니다.

static_assert는 대상 구현에서 이 원자 타입이 항상 잠금 없이 동작하는지 컴파일 시 확인합니다. 잠금 없음(Lock-free)은 모든 플랫폼에서 동일한 실행 시간이나 하드웨어 데드라인을 보장한다는 뜻이 아닙니다. 두 인덱스의 alignas(64)는 흔한 캐시 라인 크기를 가정해 서로 다른 스레드의 쓰기가 같은 캐시 라인을 경쟁하는 거짓 공유(False Sharing)를 줄이려는 선택입니다. 64바이트가 모든 CPU의 캐시 라인 크기라는 뜻은 아니며, 실제 대상에서 확인해야 합니다.

## 콜백에서도 처리량을 제한합니다

큐에서 읽는 함수가 기다리지 않더라도, 콜백에서 큐가 빌 때까지 계속 읽으면 생산자가 명령을 추가하는 동안 반복이 길어질 수 있습니다. 블록당 처리할 명령 수에 상한을 두겠습니다. 다음 코드는 위 큐와 함께 사용하는 C++17 함수이며 오디오 API 자체가 아닙니다. gain은 오디오 스레드만 접근하고, 입력 mono 버퍼가 이미 준비된 상황입니다.

```cpp
void renderBlock(GainQueue<4>& queue, float& gain,
                 float* mono, std::size_t frames) noexcept {
    GainCommand cmd{};
    for (unsigned i = 0; i < 3; ++i) {
        if (!queue.try_pop(cmd))
            break;
        gain = cmd.gain;
    }

    for (std::size_t i = 0; i < frames; ++i)
        mono[i] *= gain;
}
```

예제는 블록 시작 시 최대 3개 명령을 반영합니다. 명령이 비어 있으면 기존 gain을 유지하고, 가득 찬 경우 생산자의 try_push가 false를 반환합니다. 생산자 쪽에서 최신 볼륨 목표를 따로 보관했다가 다음 게임 틱에 다시 시도하는 정책을 둘 수 있습니다. 반면 재생 시작이나 정지처럼 순서가 중요한 이벤트를 조용히 버리는 정책은 적합하지 않을 수 있습니다. 명령 성격에 맞게 큐 용량, 우선순위, 실패 처리를 정해야 합니다. 갑작스러운 gain 변경의 클릭음을 줄이는 램프 처리와 샘플 단위 예약은 이 예제의 범위 밖입니다.

48kHz, 256프레임 조건에서 블록이 초당 187.5회 처리된다고 가정하면 최대 562.5개 명령/초라는 이론상 소비율을 계산할 수 있습니다. 생산자가 순간적으로 네 개를 넣으면 수용량 3인 큐에서 하나는 실패할 수 있습니다. 평균 입력률이 소비율보다 낮더라도 순간적인 집중 입력은 별도 문제입니다. 이 수치는 오디오 성능 측정값이 아닙니다.

실제 PortAudio V19는 [PaUtilRingBuffer](https://files.portaudio.com/docs/v19-doxydocs-dev/pa__ringbuffer_8h.html)라는 단일 읽기·쓰기 실행 흐름용 순환 버퍼를 소스로 제공합니다. 사전 할당된 메모리의 수명을 유지해야 하며 통상 라이브러리의 공개 함수로 노출되지 않습니다. 이 구현의 인덱스 표현과 전체 용량 처리 방식은 오늘의 한 칸 비우기 예제와 다릅니다. [공개 소스](https://github.com/PortAudio/portaudio/blob/master/src/common/pa_ringbuffer.c)를 읽을 때 이 차이를 구분해 보세요.

## 오늘 얻어갈 것

게임 스레드의 지연이 소리 끊김으로 전파되는 이유는 오디오 콜백이 공유 잠금의 해제를 기다릴 수 있기 때문입니다. 정확히 한 생산자와 한 소비자라는 조건이 맞으면 사전 할당된 순환 버퍼로 데이터 전달과 공간 반환을 분리할 수 있습니다. atomic 인덱스만 추가하는 것이 아니라 두 방향의 release와 acquire가 일반 슬롯 접근을 보호하도록 설계해야 합니다.

코드에서는 빈 큐, 꽉 찬 큐, 인덱스 순환, 순서 보존을 먼저 검증합니다. 스레드를 실제로 두 개 실행하는 스트레스 검사에서 명령 번호가 누락되거나 뒤바뀌지 않는지 확인하되 테스트 통과만으로 메모리 모델의 정확성을 증명했다고 보지는 않습니다. 실제 오디오 환경에서는 콜백 시간의 최댓값과 상위 백분위, 큐 포화 횟수, 장치의 언더런을 함께 기록합니다. 콜백 안에서 직접 로그를 출력하지 말고 나중에 게임 스레드에서 수집합니다.

다수의 작업 스레드가 동시에 큐에 쓰는 구조라면 이 구현을 그대로 사용하지 않습니다. 먼저 게임 스레드에서 명령을 모으거나 다중 생산자에 맞는 검증된 자료 구조를 선택합니다. 콜백을 멈춘 뒤에만 큐를 파괴하거나 초기화하는 수명 규칙도 필요합니다.

## 출처

- [PortAudio V19 — Writing a Callback Function](https://portaudio.com/docs/v19-doxydocs/writing_a_callback.html): 콜백의 실행 시간 제약, mutex 및 할당 회피.
- [PortAudio V19 — pa_ringbuffer.h](https://files.portaudio.com/docs/v19-doxydocs-dev/pa__ringbuffer_8h.html): 단일 생산자·소비자, 사전 할당, 버퍼 용량 조건.
- [PortAudio — pa_ringbuffer.c 공개 소스](https://github.com/PortAudio/portaudio/blob/master/src/common/pa_ringbuffer.c): 실제 구현 비교. 원저작권 표기는 1999–2000년이며 현재 master를 참고했습니다.
- [C++ 공개 작업 초안 — atomics.order](https://eel.is/c++draft/atomics.order): release/acquire 및 relaxed 동작의 의미. 예제는 C++17 문법을 사용했습니다.

자료 확인일: 2026-12-22. 실제 오디오 장치에서 콜백의 실행 시간과 언더런은 측정하지 않았습니다.
