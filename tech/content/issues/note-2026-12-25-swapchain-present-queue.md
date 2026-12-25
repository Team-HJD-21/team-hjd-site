# 60Hz 화면에 두 프레임을 그렸는데 왜 더 오래된 장면이 보일까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## 렌더링은 끝났는데 화면은 아직 이전 장면입니다

60Hz 모니터에서 카메라를 빠르게 움직이는 게임을 만들고 있습니다. GPU가 한 화면 갱신 주기 안에 프레임 두 개를 완성했는데, 다음 갱신 때 더 오래된 프레임이 나타납니다. GPU 계산이 빨라졌는데도 입력에 대한 반응이 기대만큼 빨라지지 않는 이유는 무엇일까요?

GPU가 이미지를 완성하는 시점과 화면에 그 이미지가 표시되는 시점은 다릅니다. 오늘은 Vulkan의 표시 모드(Presentation Mode)가 그 사이에서 어떤 선택을 하는지 살펴보겠습니다. 특히 두 프레임이 모두 준비된 상황에서 FIFO와 MAILBOX가 무엇을 다르게 처리하는지 계산합니다.

## GPU와 화면 사이에는 또 하나의 대기열이 있습니다

스왑체인(Swapchain)은 화면에 표시할 수 있는 이미지들을 관리하는 객체입니다. 애플리케이션은 사용 가능한 이미지를 획득하고, 해당 이미지에 GPU 명령으로 렌더링한 뒤 표시 요청(Present Request)을 제출합니다. Vulkan에서는 각각 `vkAcquireNextImageKHR`, 렌더링 제출, `vkQueuePresentKHR`로 이어집니다. 실제 구현에는 적절한 이미지 레이아웃 전환, 큐 소유권 처리와 세마포어 동기화도 필요합니다.

모니터는 60Hz라면 약 16.67ms마다 갱신됩니다. 수직 블랭크(Vertical Blank, VBlank)는 연속된 화면 스캔 사이의 구간입니다. 화면을 읽는 도중 표시 이미지가 바뀌면 위쪽과 아래쪽에 서로 다른 장면이 나타나는 테어링(Tearing)이 발생할 수 있습니다.

[Khronos의 Vulkan 표시 모드 명세](https://docs.vulkan.org/refpages/latest/refpages/source/VkPresentModeKHR.html)는 표시 요청의 처리 정책을 구분합니다. 여기서는 두 모드에 집중합니다.

- `VK_PRESENT_MODE_FIFO_KHR`: 먼저 들어온 요청을 먼저 꺼냅니다. 각 VBlank에서 대기 요청 하나를 처리합니다.
- `VK_PRESENT_MODE_MAILBOX_KHR`: 대기 중인 요청을 하나만 유지합니다. 다음 VBlank 전에 새로운 요청이 들어오면 이전 대기 요청을 교체합니다.

두 모드 모두 테어링을 방지하는 정책입니다. 다만 FIFO만 모든 지원 표면에서 보장되는 기본 모드이며 MAILBOX의 사용 가능 여부는 표면별로 확인해야 합니다. 표시 대기열은 GPU 명령 큐나 CPU의 작업 큐와는 다른 개념입니다.

## 4ms와 8ms에 준비된 두 장면

60Hz 고정 주사율을 가정합니다. 0ms에 기존 이미지 O가 표시되었고 이후 A, B가 각각 4ms, 8ms에 표시 엔진이 처리할 수 있는 상태가 되었다고 합시다. FIFO에서 둘을 보관할 만큼 스왑체인 이미지가 충분하다고 가정합니다. 추가 프레임은 제출하지 않습니다.

![0ms의 기존 이미지 O, 4ms에 준비된 A, 8ms에 준비된 B가 FIFO에서는 16.67ms와 33.33ms에 차례로 표시되고 MAILBOX에서는 16.67ms에 B가 표시되는 비교.](assets/present-timeline.svg)

*직접 만든 개념도입니다. 고정 60Hz, 두 요청 모두 준비 완료, 충분한 이미지와 이상적인 표시 엔진을 가정한 계산이며 실제 GPU 또는 모니터 측정값은 아닙니다.*

FIFO에서는 8ms 시점의 대기열이 A, B 순서입니다. 첫 번째 VBlank에서 A가 선택되고, 두 번째에서 B가 선택됩니다. MAILBOX는 A를 B로 교체합니다. 첫 번째 VBlank에 B가 선택되고 그 다음 갱신에서도 새 요청이 없다면 B가 유지됩니다.

| 모드 | 16.67ms에 표시 | 33.33ms에 표시 | B의 준비 후 첫 표시까지 |
|---|---|---|---:|
| FIFO | A | B | 약 25.33ms |
| MAILBOX | B | B 유지 | 약 8.67ms |

갱신 주기를 $T=1000/60$ ms라고 두면, B가 표시될 때까지의 대기 시간은 FIFO에서 $2T-8$, MAILBOX에서는 $T-8$입니다. 차이는 정확히 한 갱신 주기인 약 16.67ms입니다.

이 수치는 입력 지연 전체가 아닙니다. 입력 샘플링부터 게임 로직, CPU 명령 기록, GPU 실행, 표시 대기, 화면 스캔과 픽셀 응답까지 여러 구간이 존재합니다. 위 계산은 그중 표시 준비 이후 첫 표시 경계까지만 비교합니다.

MAILBOX에서는 A를 계산한 GPU 비용이 사라지는 것이 아니라 A가 화면에 표시되지 않는 것입니다. 이미지가 재사용 가능해질 수는 있지만 이미 실행한 렌더링을 되돌리지는 않습니다.

## 작은 대기열을 C++17로 모델링하기

다음 코드는 실제 C++17 예제입니다. Vulkan 호출을 하지 않고 준비 완료된 두 요청의 선택만 모델링합니다. 시간은 마이크로초 단위로 반올림했으며, 각 갱신에서 새 요청이 없으면 직전 이미지를 유지합니다.

```cpp
#include <cassert>
#include <deque>

enum class Mode { Fifo, Mailbox };

struct Frame {
    char id;
    int readyUs;
};

class PresentModel {
    Mode mode;
    std::deque<Frame> pending;
    Frame current{'O', 0};

public:
    explicit PresentModel(Mode m) : mode(m) {}

    // 호출 순서는 준비 완료 시간 순서라고 가정합니다.
    void ready(Frame f) {
        if (mode == Mode::Mailbox)
            pending.clear();
        pending.push_back(f);
    }

    Frame refresh() {
        if (!pending.empty()) {
            current = pending.front();
            pending.pop_front();
        }
        return current;
    }
};

int main() {
    PresentModel fifo(Mode::Fifo);
    PresentModel mailbox(Mode::Mailbox);

    for (auto* model : {&fifo, &mailbox}) {
        model->ready({'A', 4000});
        model->ready({'B', 8000});
    }

    constexpr int first = 16667;
    constexpr int second = 33333;

    assert(fifo.refresh().id == 'A');
    auto b1 = fifo.refresh();
    assert(b1.id == 'B');
    assert(second - b1.readyUs == 25333);

    auto b2 = mailbox.refresh();
    assert(b2.id == 'B');
    assert(first - b2.readyUs == 8667);
    assert(mailbox.refresh().id == 'B');
}
```

FIFO 모형은 큐 크기를 제한하지 않았습니다. 실제로는 획득할 수 있는 이미지의 수가 제한되므로 렌더러가 계속 앞서 나가면 어느 시점에 대기해야 합니다. 역압(Backpressure)은 소비 측이 더 이상 데이터를 받아들일 수 없어 생산 속도가 제한되는 현상입니다. 실제 스왑체인에서는 이미지 획득이나 표시 호출 등이 그 영향을 받을 수 있습니다.

## Vulkan에서 표시 모드를 고르는 위치

실제 엔진에서는 물리 장치와 표면의 조합에 대해 지원 모드를 조회합니다. 아래는 이미 유효한 Vulkan 물리 장치와 표면이 주어졌을 때의 C++17 API 사용 코드입니다. 초기화와 렌더 루프를 모두 구현한 코드는 아닙니다.

```cpp
#include <vulkan/vulkan.h>
#include <algorithm>
#include <stdexcept>
#include <vector>

VkPresentModeKHR choosePresentMode(
    VkPhysicalDevice physical, VkSurfaceKHR surface,
    bool preferMailbox)
{
    for (;;) {
        uint32_t count = 0;
        auto result = vkGetPhysicalDeviceSurfacePresentModesKHR(
            physical, surface, &count, nullptr);
        if (result != VK_SUCCESS || count == 0)
            throw std::runtime_error("Present mode count failed");

        std::vector<VkPresentModeKHR> modes(count);
        result = vkGetPhysicalDeviceSurfacePresentModesKHR(
            physical, surface, &count, modes.data());
        if (result == VK_INCOMPLETE)
            continue;
        if (result != VK_SUCCESS)
            throw std::runtime_error("Present mode query failed");
        modes.resize(count);

        auto has = [&](VkPresentModeKHR mode) {
            return std::find(modes.begin(), modes.end(), mode)
                != modes.end();
        };

        if (preferMailbox && has(VK_PRESENT_MODE_MAILBOX_KHR))
            return VK_PRESENT_MODE_MAILBOX_KHR;
        if (has(VK_PRESENT_MODE_FIFO_KHR))
            return VK_PRESENT_MODE_FIFO_KHR;
        throw std::runtime_error("No supported FIFO mode");
    }
}
```

이 반환값을 스왑체인을 생성할 때 `VkSwapchainCreateInfoKHR::presentMode`에 넣습니다. 모드를 런타임에 바꾸려면 기본 경로에서는 스왑체인 재생성과 기존 리소스 수명 처리가 필요합니다. 동적 모드 변경을 지원하는 확장 경로는 이 예제의 범위 밖입니다. 조회 중 결과 개수가 바뀌어 `VK_INCOMPLETE`가 오면 다시 조회합니다. 실제 제품에서는 반복되는 실패나 표면 소실을 별도로 처리해야 합니다.

스왑체인의 최소 이미지 수인 `minImageCount`와 동시에 실행할 프레임 수(Frames in Flight), 그리고 표시 모드도 구분해야 합니다. 이미지가 세 개 있다고 반드시 MAILBOX가 되는 것은 아닙니다. 이미지 수는 사용 가능한 저장 공간과 관련되고, 표시 모드는 준비된 요청을 선택하는 정책이며, 프레임 수 제한은 애플리케이션이 얼마나 앞서 실행할지를 정합니다.

## 어떤 모드가 더 좋은가요?

입력 반응이 중요한 게임에서 MAILBOX는 오래된 대기 프레임을 건너뛸 수 있습니다. 반면 표시되지 않을 프레임을 계속 렌더링하면 GPU 전력과 열을 더 소비할 수 있습니다. FIFO는 준비된 프레임의 순서를 보존하지만 대기열이 쌓이면 화면에 표시되는 상태가 오래될 수 있습니다. FIFO에서도 제출 속도와 동시 실행 프레임 수를 조절하면 지연을 줄일 수 있습니다.

프레임 페이싱(Frame Pacing)은 화면 갱신과 게임의 프레임 생산 시점을 조율하는 작업입니다. Android의 공식 Frame Pacing 라이브러리인 Swappy는 표시 타임스탬프와 동기화 펜스를 활용해 큐가 과도하게 쌓이는 것을 줄이는 사례입니다. [Android 개발자 문서](https://developer.android.com/games/sdk/frame-pacing/)는 가능한 한 빨리 프레임을 제출하는 방식의 부작용도 설명합니다.

실험할 때는 동일한 장면에서 모드와 프레임 수 제한을 각각 바꾸고 CPU의 이미지 획득 대기, GPU 시간, 표시 간격을 별도로 기록해 보세요. `vkQueuePresentKHR` 호출이 성공하거나 GPU 펜스가 완료되었다고 실제 픽셀이 이미 화면에 나타났다는 뜻은 아닙니다. 플랫폼의 표시 타이밍 측정이나 외부 입력-화면 측정 장치가 필요할 수 있습니다. 가변 주사율, 창 합성기, 드라이버 및 GPU 실행 시간이 결과에 영향을 주므로 위의 16.67ms 차이를 보편적인 실측 개선량으로 해석하지 않습니다.

## 오늘 얻어갈 것

60Hz에서 두 프레임을 완성해도 FIFO는 먼저 들어온 A를 보여줄 수 있습니다. MAILBOX는 아직 표시되지 않은 A를 B로 바꾸어 더 최근 장면을 선택하지만, 그만큼 이미 렌더링한 결과를 버릴 수 있습니다.

렌더러를 최적화할 때 평균 FPS만 확인하지 말고 스왑체인 생성 코드의 표시 모드, 실제 이미지 수, 동시 실행 프레임 제한을 함께 확인해 보세요. 프로파일러에서 GPU 실행 구간이 줄었는데 반응이 그대로라면 GPU 계산과 화면 표시 사이에 대기열이 쌓이는지도 살펴볼 가치가 있습니다.

## 출처

- [Khronos — Vulkan SDK 1.4.341.1, Window System Integration](https://vulkan.lunarg.com/doc/view/1.4.341.1/linux/antora/spec/latest/chapters/VK_KHR_surface/wsi.html)
- [Khronos — VkPresentModeKHR](https://docs.vulkan.org/refpages/latest/refpages/source/VkPresentModeKHR.html)
- [Khronos — vkGetPhysicalDeviceSurfacePresentModesKHR](https://docs.vulkan.org/refpages/latest/refpages/source/vkGetPhysicalDeviceSurfacePresentModesKHR.html)
- [Khronos — VkSwapchainCreateInfoKHR](https://docs.vulkan.org/refpages/latest/refpages/source/VkSwapchainCreateInfoKHR.html)
- [Khronos — vkQueuePresentKHR](https://docs.vulkan.org/refpages/latest/refpages/source/vkQueuePresentKHR.html)
- [Android Developers — Frame Pacing library](https://developer.android.com/games/sdk/frame-pacing/)

Vulkan 명세의 1.4 계열과 2026년 12월 25일에 확인한 공개 API 참조 및 Android 공식 문서를 바탕으로 작성했습니다.
