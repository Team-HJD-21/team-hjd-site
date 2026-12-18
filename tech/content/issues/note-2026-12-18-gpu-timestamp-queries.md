# CPU에서는 0.2ms인데 왜 GPU에서는 4ms가 걸릴까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## CPU 타이머는 무엇을 재고 있었을까요?

게임에 블룸 효과를 추가하고 CPU 타이머로 렌더 패스 함수의 시작과 끝을 측정했습니다. 명령을 기록하는 데 0.2ms밖에 걸리지 않았는데 GPU 프로파일러에서는 같은 효과의 구간이 4ms라고 나옵니다. 어느 쪽이 잘못된 것일까요?

두 값은 서로 다른 일을 측정할 수 있습니다. 오늘은 Direct3D 12의 타임스탬프를 사용해 CPU 명령 기록과 GPU 실행 구간을 분리하고, 측정 자체가 프레임을 멈추지 않도록 결과를 읽는 방법을 알아봅니다.

## 명령을 적는 일과 실행하는 일을 나눕니다

**명령 리스트(Command List)**는 그리기, 연산, 리소스 상태 변경 등을 기록하는 객체입니다. CPU가 리스트에 Dispatch를 기록했다고 해서 그 순간 GPU의 연산이 끝나는 것은 아닙니다. 리스트를 닫고 명령 큐(Command Queue)에 제출하면 GPU가 처리할 작업이 됩니다. [Microsoft PIX의 GPU 작업 캡처 설명](https://devblogs.microsoft.com/pix/capturinggpuwork/)에서도 명령 기록과 제출을 구분합니다.

CPU에서 기록 함수만 감싼 타이머는 기록 작업과 그 구간에 포함된 CPU 비용을 측정합니다. 이미 제출한 명령이 GPU에서 끝날 때까지 걸리는 시간은 포함하지 않습니다. 반대로 GPU의 완료 구간은 CPU에서 다음 프레임을 준비하는 시간과 겹칠 수 있습니다.

**타임스탬프 쿼리(Timestamp Query)**는 GPU가 명령을 처리하는 중에 시간 카운터를 기록하는 기능입니다. Direct3D 12에서는 앞선 작업이 완료되는 경계에서 값을 얻습니다. 이를 파이프라인 끝(End of Pipe, EOP) 타임스탬프라고 부릅니다. 측정할 패스의 전후에 기록 명령을 넣으면 두 완료 경계의 간격을 구할 수 있습니다. [Direct3D 12 Timing 문서](https://learn.microsoft.com/en-us/windows/win32/direct3d12/timing)가 이 동작을 정의합니다.

## 4ms를 틱에서 계산해 봅니다

같은 direct 큐에서 하나의 블룸 연산을 측정한다고 가정하겠습니다. CPU는 가상의 공통 시간선에서 0~0.2ms에 명령을 기록하고 0.2ms에 제출합니다. 앞선 GPU 작업 때문에 첫 완료 타임스탬프는 2ms, 다음 타임스탬프는 6ms에 기록됩니다. 실제 구현에서 CPU와 GPU의 시계는 별개이며, 그림의 공통 시간선은 이미 대응 관계를 알고 있다고 가정한 설명용 좌표입니다.

큐의 타임스탬프 빈도(Frequency)는 초당 카운터 틱 수입니다. 장치에서 조회한 빈도가 10,000,000 ticks/s라고 가정하고 두 값이 각각 8,000,000과 8,040,000이라면 다음과 같습니다.

| 항목 | 값 |
|---|---:|
| CPU 기록 시간 | 0.2ms |
| 시작 경계 카운터 | 8,000,000 ticks |
| 끝 경계 카운터 | 8,040,000 ticks |
| 차이 | 40,000 ticks |
| 큐 카운터 빈도 | 10,000,000 ticks/s |
| GPU 완료 경계 사이 시간 | 4ms |

계산은 다음과 같습니다.

`milliseconds = (endTicks - beginTicks) × 1000 / frequency`

40,000틱을 초당 10,000,000틱으로 나누면 0.004초, 즉 4ms입니다. GPU 타임스탬프의 빈도가 GPU 코어의 동작 클럭과 같다고 가정해서는 안 됩니다. 큐마다 실제 빈도를 조회하세요.

![CPU 기록 0에서 0.2ms와 GPU 완료 경계 2에서 6ms를 비교한 시간선. GPU 틱 차이는 40000이며 4ms에 해당합니다.](assets/timestamp-timeline.svg)

*직접 제작한 개념도입니다. 가상의 정렬된 시간선과 카운터 값으로 계산했으며 실제 PIX 캡처나 GPU 벤치마크가 아닙니다.*

CPU 기록 시간 0.2ms와 GPU 구간 4ms를 더해서 프레임 비용이 4.2ms라고 결론 내릴 수는 없습니다. 앞선 작업의 대기, 명령 제출 시점, 다른 CPU 작업과의 중첩을 함께 봐야 합니다. 또한 완료 경계 사이의 4ms는 셰이더가 단독으로 실행됐을 때의 순수 비용을 보장하지 않습니다.

## Direct3D 12에서 두 경계를 기록합니다

**쿼리 힙(Query Heap)**은 GPU 쿼리를 인덱스로 관리하는 객체입니다. direct 큐용 타임스탬프 힙을 만들고 두 인덱스를 예약합니다. 다음은 초기화된 Direct3D 12 장치와 direct 큐가 있는 C++ 부분 예제입니다. ThrowIfFailed는 실패한 HRESULT를 예외로 처리하는 애플리케이션의 보조 함수이며 D3D12 API가 아닙니다.

```cpp
D3D12_QUERY_HEAP_DESC desc{};
desc.Type = D3D12_QUERY_HEAP_TYPE_TIMESTAMP;
desc.Count = 2;
desc.NodeMask = 0;

Microsoft::WRL::ComPtr<ID3D12QueryHeap> heap;
ThrowIfFailed(device->CreateQueryHeap(
    &desc, IID_PPV_ARGS(&heap)));

UINT64 frequency = 0;
ThrowIfFailed(queue->GetTimestampFrequency(&frequency));
```

타임스탬프는 시작과 끝을 한 쿼리로 묶는 방식이 아닙니다. 두 지점에 각각 EndQuery를 호출합니다. 타임스탬프 타입에는 BeginQuery를 사용하지 않습니다. 블룸 패스용 파이프라인과 디스크립터가 설정되어 있고 필요한 리소스 배리어가 적용된 상태라고 가정하겠습니다. readback은 최소 16바이트의 READBACK 힙 버퍼이며 COPY_DEST 상태입니다.

```cpp
cmd->EndQuery(heap.Get(), D3D12_QUERY_TYPE_TIMESTAMP, 0);

// Record the bloom dispatch using already-bound state.
cmd->Dispatch(groupsX, groupsY, 1);

cmd->EndQuery(heap.Get(), D3D12_QUERY_TYPE_TIMESTAMP, 1);
cmd->ResolveQueryData(
    heap.Get(), D3D12_QUERY_TYPE_TIMESTAMP,
    0, 2, readback.Get(), 0);

ThrowIfFailed(cmd->Close());
ID3D12CommandList* lists[] = {cmd};
queue->ExecuteCommandLists(1, lists);
ThrowIfFailed(queue->Signal(fence.Get(), fenceValue));
```

[ResolveQueryData 문서](https://learn.microsoft.com/en-us/windows/win32/api/d3d12/nf-d3d12-id3d12graphicscommandlist-resolvequerydata)에 따라 쿼리 두 개를 연속된 UINT64 두 개로 읽기 버퍼에 기록합니다. 목적지 오프셋은 8바이트 배수여야 합니다. 아직 기록하지 않은 쿼리를 resolve해서는 안 됩니다. 위 코드에서 fenceValue는 해당 큐에서 단조 증가하도록 관리하는 완료 값입니다. 리소스 생성, 명령 할당기 관리, 오류 복구 코드는 생략했습니다.

## 완료된 결과만 읽습니다

**펜스(Fence)**는 CPU가 GPU 작업의 완료 지점을 확인할 수 있도록 하는 동기화 객체입니다. 앞 코드에서 resolve 뒤에 Signal을 제출했으므로 해당 값에 도달하면 그 결과를 읽을 수 있습니다. Map 자체가 GPU의 완료를 기다려 주는 것은 아닙니다.

다음 부분 예제는 같은 프레임 슬롯의 결과를 나중에 수집하는 함수입니다. frequency가 유효하고 카운터가 역행하지 않는 정상 측정만 채택합니다. 두 큰 정수의 차이를 먼저 구하면 각 값을 실수로 바꾸고 빼는 방식에서 생길 수 있는 정밀도 손실도 줄일 수 있습니다.

```cpp
#include <cstdint>
#include <cstring>
#include <optional>

std::optional<double> TryReadGpuMs(
    ID3D12Fence* fence, UINT64 fenceValue,
    ID3D12Resource* readback, UINT64 frequency)
{
    const UINT64 completed = fence->GetCompletedValue();
    if (completed == UINT64_MAX || completed < fenceValue)
        return std::nullopt;
    if (frequency == 0)
        return std::nullopt;

    void* ptr = nullptr;
    D3D12_RANGE readRange{0, 2 * sizeof(UINT64)};
    if (FAILED(readback->Map(0, &readRange, &ptr)))
        return std::nullopt;

    UINT64 ticks[2]{};
    std::memcpy(ticks, ptr, sizeof(ticks));
    D3D12_RANGE writtenRange{0, 0};
    readback->Unmap(0, &writtenRange);

    if (ticks[1] < ticks[0])
        return std::nullopt;
    return double(ticks[1] - ticks[0]) * 1000.0
           / double(frequency);
}
```

실제 시스템에서는 장치 제거와 정상적인 미완료 상태를 별도 오류로 처리하고, 결과를 소비한 슬롯만 재사용합니다. 예제는 두 상황을 모두 값 없음으로 표현한 간단한 부분 코드입니다. 결과가 아직 준비되지 않았다면 CPU를 즉시 멈추는 대신 다음 프레임에서 다시 확인할 수 있습니다.

여러 프레임이 동시에 진행된다면 각 슬롯에 쿼리 인덱스 두 개, 결과 버퍼 영역 16바이트, 완료 펜스 값, 원래 프레임 번호를 연결합니다. 슬롯이 남지 않으면 이번 측정을 생략하거나 수집 빈도를 줄이는 정책도 가능합니다. 프로파일링 때문에 매 프레임 GPU 완료를 강제하면 원래 관찰하려던 실행 흐름 자체가 변할 수 있습니다.

## 숫자가 가리키는 범위를 이해합니다

Direct3D 12의 타임스탬프는 완료 경계 기반입니다. 두 인접한 패스가 GPU 내부에서 일부 겹치면 앞 패스의 완료 이후에 남은 작업만 다음 구간에 반영될 수 있습니다. 반대로 의존성 대기나 리소스 경쟁이 구간을 늘릴 수도 있습니다. 측정한 4ms를 해당 셰이더의 독립 실행 비용이라고 해석하지 않는 이유입니다.

[PIX GPU Captures 문서](https://devblogs.microsoft.com/pix/gpu-captures/)는 작업 자체의 시작과 끝을 기준으로 한 Execution Duration과 인접 완료 경계의 차이인 EOP Duration을 구별합니다. [2019년 7월 11일 PIX 개발팀의 설명](https://devblogs.microsoft.com/pix/gpu-timing-data-in-new-timing-captures/)은 서로 다른 큐의 중첩을 시간선에 표시하는 방법도 소개합니다. 현재의 [Timing Captures 문서](https://devblogs.microsoft.com/pix/timing-captures-new/)를 참고하면 실제 게임에서 CPU 제출과 GPU 실행을 함께 볼 수 있습니다.

서로 다른 큐의 카운터 값을 그대로 빼거나 CPU의 타이머 값과 직접 비교하지 않습니다. 같은 큐 안에서 구간을 계산하고, CPU와 GPU의 시간선을 맞추려면 GetClockCalibration으로 얻은 대응 값과 각 카운터의 빈도를 사용합니다. 장치 및 유휴 상태에 따른 시계 특성도 고려해야 하므로 긴 구간의 단순한 한 번의 보정을 절대적인 시각으로 간주하지 않습니다.

## 오늘 얻어갈 것

CPU의 0.2ms는 이 예제에서 명령 기록에 걸린 시간이고 GPU의 4ms는 두 완료 경계 사이에 흐른 시간입니다. 서로 다른 측정 대상이므로 값이 달라도 모순이 아닙니다. GPU 타임스탬프는 같은 큐에서 틱 차이를 구하고 큐의 빈도로 나눠 시간으로 환산한 뒤 완료된 결과만 읽습니다.

PIX Timing Capture에서 CPU 제출, GPU 큐의 실행과 다른 패스의 중첩을 먼저 살펴보세요. 자체 측정기를 만들었다면 프레임 번호, 큐 종류, 쿼리 인덱스, 두 원시 틱, 빈도, 펜스 완료 여부를 함께 기록합니다. 효과를 끄고 켠 동일한 장면에서 여러 프레임의 분포를 비교하되 CPU와 GPU의 숫자를 무조건 더하지 않습니다. GPU 계측을 위해 넣은 대기 자체가 병목을 만드는지도 확인하면 좋겠습니다.

## 출처

- [Microsoft — Timing (Direct3D 12 Graphics)](https://learn.microsoft.com/en-us/windows/win32/direct3d12/timing): 타임스탬프 빈도, 보정, 완료 경계.
- [Microsoft — Queries](https://learn.microsoft.com/en-us/windows/win32/direct3d12/queries): 쿼리 힙과 타임스탬프의 사용 규칙.
- [Microsoft — GetTimestampFrequency](https://learn.microsoft.com/en-us/windows/win32/api/d3d12/nf-d3d12-id3d12commandqueue-gettimestampfrequency): D3D12 API, 문서 갱신 2024년 2월 22일.
- [Microsoft — EndQuery](https://learn.microsoft.com/en-us/windows/win32/api/d3d12/nf-d3d12-id3d12graphicscommandlist-endquery), [ResolveQueryData](https://learn.microsoft.com/en-us/windows/win32/api/d3d12/nf-d3d12-id3d12graphicscommandlist-resolvequerydata): 기록과 결과 추출.
- [Microsoft PIX — Capturing GPU Work](https://devblogs.microsoft.com/pix/capturinggpuwork/), [GPU Captures](https://devblogs.microsoft.com/pix/gpu-captures/), [Timing Captures](https://devblogs.microsoft.com/pix/timing-captures-new/): CPU와 GPU 시간선 및 측정 구간 해석.
- [Cooper Partin — GPU timing data in New Timing Captures](https://devblogs.microsoft.com/pix/gpu-timing-data-in-new-timing-captures/), 2019년 7월 11일: PIX 개발팀의 GPU 중첩 분석 설명.

자료 확인일: 2026-12-18. 수치는 설명용 가정이며 D3D12 코드 컴파일, 실제 GPU 실행 및 성능 측정은 수행하지 않았습니다.
