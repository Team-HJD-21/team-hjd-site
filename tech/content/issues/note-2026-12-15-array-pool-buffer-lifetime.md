# 배열을 재사용했는데 왜 이전 패킷의 데이터가 섞일까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## 할당을 줄였는데 이상한 데이터가 들어옵니다

멀티플레이 게임에서 캐릭터 위치를 담은 20바이트 메시지를 매 프레임 만듭니다. 임시 배열의 할당을 줄이기 위해 C#의 ArrayPool로 바꿨는데, 수신 측에서 예상보다 긴 메시지를 받거나 간헐적으로 다른 위치 정보가 나타납니다. 가비지 컬렉터의 부담을 줄이려던 코드가 왜 데이터의 정확성까지 바꿨을까요?

**배열 풀링(Array Pooling)**은 사용이 끝난 배열을 보관했다가 이후 요청에 빌려주는 방식입니다. 새로운 배열을 매번 만드는 비용을 줄일 수 있지만, 배열을 빌릴 때 초기 상태와 사용 종료 시점에 관한 계약도 달라집니다. 오늘은 메시지 자체의 길이와 배열의 수명이라는 두 문제를 구분해 보겠습니다.

## 빌린 용량과 기록한 길이는 다릅니다

.NET 10의 [ArrayPool.Rent 문서](https://learn.microsoft.com/en-us/dotnet/api/system.buffers.arraypool-1.rent?view=net-10.0)에 따르면 요청한 길이 이상인 배열을 받을 수 있으며, 내용이 0으로 초기화되어 있다고 가정할 수 없습니다. 풀은 여러 크기의 배열을 재사용하므로 정확히 요청한 크기로 반환해야 할 필요가 없습니다.

20바이트를 요청해서 32바이트 배열을 받았다고 가정하겠습니다. 이 크기는 설명용 가정이지 모든 .NET 런타임에서 보장하는 결과가 아닙니다. 처음 20바이트만 새 위치 메시지로 기록했다면 나머지 12바이트에는 예전 데이터가 남아 있을 수 있습니다.

| 항목 | 바이트 수 |
|---|---:|
| 요청한 최소 용량 | 20 |
| 빌린 배열의 실제 용량 | 32 |
| 이번 메시지의 유효 데이터 | 20 |
| 이번에 기록하지 않은 뒤쪽 공간 | 12 |

이때 전체 배열을 전송하면 필요한 데이터보다 60% 많은 바이트를 보냅니다. 뒤쪽 공간이 우연히 모두 0이어도 길이는 여전히 잘못됐습니다. 수신 프로토콜이 고정 길이라면 다음 메시지의 경계까지 어긋날 수 있습니다. 반대로 직렬화 형식에 따라 가변 길이 메시지가 만들어진다면 최대 용량과 실제 기록 길이도 별도로 관리해야 합니다.

![20바이트의 유효 구간과 12바이트의 미사용 구간, 비동기 작업 완료 뒤 배열을 반납하는 올바른 순서](assets/buffer-lease.svg)

*직접 제작한 개념도. 배열 용량 32바이트와 메시지 길이 20바이트를 가정했으며, 시간선은 실행 순서를 나타냅니다. 실제 네트워크 측정 자료가 아닙니다.*

## 반납은 메모리의 사용 권한을 돌려주는 일입니다

배열을 참조하는 변수가 아직 살아 있어도 배열 사용이 허용되는 것은 아닙니다. **소유권(Ownership)**은 버퍼의 수명과 반납을 책임지는 권한이고, **대여 기간(Lease)**은 다른 코드가 버퍼를 사용할 수 있는 기간입니다. [Microsoft의 Memory 및 Span 사용 지침](https://learn.microsoft.com/en-us/dotnet/standard/memory-and-spans/memory-t-usage-guidelines)은 비동기 소비자의 작업이 종료되기 전까지 이 기간을 보장하도록 안내합니다.

다음 상황을 생각해 보세요. A가 위치 메시지를 작성하고 비동기 전송을 시작합니다. 전송이 아직 데이터를 읽고 있는데 A가 배열을 반납합니다. B가 같은 배열을 다시 빌려 자신의 메시지를 기록하면 A의 전송에도 B의 바이트가 섞일 수 있습니다. 풀은 스레드 안전하더라도 빌린 배열을 여러 작업에서 동시에 안전하게 사용하도록 만들어 주지는 않습니다.

이 문제는 배열의 인덱스가 범위를 벗어나지 않아도 발생합니다. 관리 힙에서 배열이 사라지는 문제가 아니라, 배열이 다른 소비자에게 넘어간 뒤에도 예전 소비자가 접근하는 논리적 수명 오류입니다. ReadOnlyMemory로 전달해도 원본 배열이 불변이 되는 것은 아닙니다.

## C#에서 유효 범위와 종료 시점을 함께 전달합니다

아래는 .NET 10을 기준으로 작성한 실제 C# 코드입니다. 예제를 작게 유지하기 위해 정수 다섯 개를 리틀 엔디언으로 기록합니다. 값의 의미는 엔티티 ID, 틱 번호, 양자화한 X 및 Y 좌표, 상태 플래그입니다. 전송 대상 Stream의 생성과 메시지 프레이밍, 동시 쓰기 직렬화는 호출자가 처리한다고 가정합니다.

```csharp
using System;
using System.Buffers;
using System.Buffers.Binary;
using System.IO;
using System.Threading;
using System.Threading.Tasks;

public static class PositionMessage
{
    const int Size = 20;

    static void Encode(Span<byte> dst, int id, int tick,
                       int x, int y, int flags)
    {
        BinaryPrimitives.WriteInt32LittleEndian(dst.Slice(0, 4), id);
        BinaryPrimitives.WriteInt32LittleEndian(dst.Slice(4, 4), tick);
        BinaryPrimitives.WriteInt32LittleEndian(dst.Slice(8, 4), x);
        BinaryPrimitives.WriteInt32LittleEndian(dst.Slice(12, 4), y);
        BinaryPrimitives.WriteInt32LittleEndian(dst.Slice(16, 4), flags);
    }

    public static async Task WriteAsync(Stream stream, int id,
        int tick, int x, int y, int flags, CancellationToken ct)
    {
        var pool = ArrayPool<byte>.Shared;
        byte[] buffer = pool.Rent(Size);
        try
        {
            Encode(buffer.AsSpan(0, Size), id, tick, x, y, flags);
            await stream.WriteAsync(buffer.AsMemory(0, Size), ct);
        }
        finally
        {
            pool.Return(buffer);
        }
    }
}
```

메시지 값이 7, 42, 100, -20, 1이라면 예상 바이트는 다음과 같습니다.

```text
07 00 00 00  2A 00 00 00  64 00 00 00
EC FF FF FF  01 00 00 00
```

정수 다섯 개가 각각 4바이트이므로 총 20바이트입니다. 실제 C# 컴파일 및 네트워크 실행은 수행하지 않았으며, 위 표현은 리틀 엔디언 정수 인코딩의 계산 예입니다.

Encode에는 Span을 전달해 동기적으로 정확한 범위만 기록합니다. Stream의 [WriteAsync](https://learn.microsoft.com/en-us/dotnet/api/system.io.stream.writeasync?view=net-10.0)에는 비동기 메모리 소비가 가능한 ReadOnlyMemory 범위를 전달합니다. await가 정상 완료되거나 예외 또는 취소로 종료된 뒤 finally에서 배열을 돌려줍니다. 이 예제에서는 모든 소비가 해당 WriteAsync 작업의 수명 안에서 끝난다는 API 계약에 의존합니다.

만약 전송 큐의 Enqueue가 즉시 반환하고 다른 스레드가 나중에 읽는 별도 API라면 위와 같은 finally를 그대로 사용해서는 안 됩니다. 큐에 소유권을 넘겨 실제 소비가 끝난 곳에서 정확히 한 번 반납하거나, 독립적인 복사본을 만들어야 합니다. 취소를 요청했다는 사실만으로 작업 종료를 가정하지도 않습니다. GC가 살아 있는 참조를 추적하는 것과 풀의 대여 기간을 지키는 것은 별개의 일입니다.

## 얼마나 줄어들고 무엇을 더 관리할까요?

초당 60프레임에 각 프레임마다 이런 메시지 100개를 별도 배열로 생성한다고 가정하면 초당 6,000개의 배열을 요청합니다. 내용만 계산하면 초당 120,000바이트이며 배열 객체의 헤더, 정렬, 다른 할당은 포함하지 않았습니다. 이는 실제 GC 측정값이 아닙니다.

풀이 따뜻해진 상태에서 배열을 반복 사용한다면 새 배열을 만드는 횟수를 낮출 수 있습니다. 그러나 동시에 100개 메시지의 비동기 작업이 끝나지 않았다면 배열 하나로 처리할 수 없습니다. 가정한 32바이트 용량을 기준으로 대여 중인 내용 공간만 3,200바이트가 필요하며 풀 내부에 보관된 배열은 별도입니다. 처리보다 생산이 빠르면 대기열이 커지므로 최대 동시 작업 수를 제한하는 역압(Backpressure)도 중요합니다.

[ArrayPool.Return 문서](https://learn.microsoft.com/en-us/dotnet/api/system.buffers.arraypool-1.return?view=net-10.0)는 반납 후 사용 금지, 대여 한 번당 반납 한 번, 동일한 풀에 반납하는 계약을 명시합니다. clearArray 옵션은 풀에 보관될 배열의 내용을 지워 다음 소비자에게 노출되지 않게 할 수 있습니다. 참조형 원소의 배열을 풀에 보관할 때도 남은 참조가 다른 객체의 수명을 연장할 수 있다는 점을 고려해야 합니다. 내용을 지우는 비용은 배열의 실제 길이에 따라 커질 수 있고, 반납 자체가 모든 경우의 안전한 삭제를 보장하지는 않습니다.

민감한 데이터는 별도의 요구 사항에 맞춰 지우고, 이번 예제처럼 일반 위치 데이터라도 기록한 영역만 전달하는 것이 기본입니다. 풀에서 배열을 보관하지 않거나 크기에 맞는 배열이 없어 새로 할당할 수도 있습니다. 배열 풀링이 모든 할당이나 GC를 제거한다는 뜻은 아닙니다.

## 오늘 얻어갈 것

이전 패킷의 데이터가 섞이는 이유는 크게 두 가지입니다. 첫째, 배열의 Length를 메시지 길이로 사용하면 기록하지 않은 뒤쪽까지 읽게 됩니다. 둘째, 비동기 작업이 끝나기 전에 반납하면 다음 소비자의 쓰기와 기존 소비자의 읽기가 겹칠 수 있습니다. 20바이트 예제는 정확한 범위를 전달하고 await 뒤에 반납하는 방식으로 두 문제를 나눠 해결합니다.

게임 코드에서는 메시지마다 capacity, writtenLength, 대여 및 반납 시점, 동시 대여 개수를 기록해 보세요. 할당량과 GC 시간뿐 아니라 전송 큐의 크기, 지연, 메모리 사용량도 비교해야 합니다. Unity에서 적용할 때에는 프로젝트의 API Compatibility Level과 실제 런타임에서 사용 가능한 API를 먼저 확인하고 CPU Profiler의 GC Alloc 및 메모리 변화를 측정해 보세요. 작은 동기 작업이라면 단순한 재사용 버퍼가 더 쉬울 수도 있습니다.

## 출처

- [Microsoft — .NET 10 ArrayPool Rent](https://learn.microsoft.com/en-us/dotnet/api/system.buffers.arraypool-1.rent?view=net-10.0): 최소 용량과 초기화 계약.
- [Microsoft — .NET 10 ArrayPool Return](https://learn.microsoft.com/en-us/dotnet/api/system.buffers.arraypool-1.return?view=net-10.0): 반납과 초기화 옵션.
- [Microsoft — Memory and Span usage guidelines](https://learn.microsoft.com/en-us/dotnet/standard/memory-and-spans/memory-t-usage-guidelines): 소유권, 대여 기간, 비동기 소비의 종료.
- [Microsoft — .NET 10 Stream.WriteAsync](https://learn.microsoft.com/en-us/dotnet/api/system.io.stream.writeasync?view=net-10.0): 비동기 메모리 범위 쓰기.

자료 확인일: 2026-12-15. 예제의 C# 실행과 게임 성능 측정은 수행하지 않았습니다.
