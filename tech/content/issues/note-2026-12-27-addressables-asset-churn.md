# 다음 스테이지에서도 같은 텍스처를 쓰는데 왜 다시 로드할까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## 로딩을 줄이려고 해제했는데 로딩이 한 번 더 생겼습니다

게임에서 첫 번째 전투 구역을 벗어나 두 번째 전투 구역으로 이동합니다. 두 구역의 머티리얼은 다르지만 같은 금속 텍스처를 사용합니다. 첫 구역의 에셋을 모두 해제하고 다음 구역을 로드하면 메모리를 아낄 수 있을 것 같습니다. 그런데 프로파일러에는 공통 텍스처 번들이 언로드된 직후 다시 로드되는 구간이 나타납니다. 왜 같은 데이터를 두 번 준비할까요?

오늘은 Unity Addressables 1.21 계열의 AssetBundle 기반 로딩을 기준으로, 참조 횟수와 번들의 수명을 구분해 보겠습니다. 특히 해제와 로드의 순서만 바꿔 불필요한 재로드를 줄일 수 있는 조건을 알아봅니다.

## 에셋을 해제하는 것과 메모리가 비는 것은 다릅니다

참조 횟수(Reference Count)는 로딩 시스템이 해당 리소스를 필요로 하는 참조를 추적하기 위해 사용하는 수입니다. Addressables의 `LoadAssetAsync<T>`를 호출하면 결과를 관리하는 `AsyncOperationHandle<T>`를 받습니다. 작업 결과가 필요할 동안 그 로드에 대응하는 참조를 유지하고, 더 이상 필요 없다면 `Addressables.Release`로 해제합니다.

핸들은 C# 변수의 생존 여부와 다른 개념입니다. 같은 핸들 값을 다른 변수에 복사한다고 별도의 로드 참조가 생기는 것은 아닙니다. 반대로 같은 주소를 두 번 로드하여 두 번 참조를 얻었다면 대응하는 해제도 두 번 필요합니다. 내부 작업이 재사용되는지와 호출자의 해제 책임은 구분해야 합니다.

에셋 번들(AssetBundle)은 여러 에셋을 묶어 읽을 수 있게 만든 배포 단위입니다. 하나의 머티리얼이 다른 번들에 포함된 텍스처를 참조한다면 그 번들도 로딩 의존성(Loading Dependency)이 됩니다. Addressables는 이런 의존성도 추적합니다.

[Addressables 1.21.21 메모리 관리 문서](https://docs.unity.cn/Packages/com.unity.addressables%401.21/manual/MemoryManagement.html)는 에셋의 참조 횟수가 0이 되어도 소속 번들이 아직 필요한 동안에는 메모리가 즉시 해제되지 않을 수 있다고 설명합니다. 따라서 에셋의 해제 상태와 실제 메모리 사용량을 같은 수치로 해석하면 안 됩니다.

## 공통 텍스처 번들이 잠깐 아무에게도 필요하지 않을 때

A 구역의 머티리얼은 번들 A, B 구역의 머티리얼은 번들 B에 있습니다. 두 머티리얼이 사용하는 텍스처는 공통 번들 S에 있다고 가정합니다. 다른 로드나 참조는 없으며 이 예제에서는 각 구역에서 공통 번들로 이어지는 논리적 의존성 하나씩만 계산합니다.

![먼저 A를 해제하는 경우 S의 논리적 참조 수가 1에서 0, 다시 1로 변하고 B를 먼저 확보하는 경우 1에서 2, 다시 1로 변하는 비교.](assets/churn-timeline.svg)

*직접 만든 개념도입니다. 숫자는 A와 B에서 S로 이어지는 논리적 의존성 수이며 실제 Addressables 내부 작업의 참조 횟수나 프로파일러 측정값은 아닙니다.*

먼저 A를 해제하면 S의 마지막 참조가 없어집니다. 다른 참조가 없고 실제 언로드까지 완료되었다면 B를 로드할 때 S를 다시 준비해야 합니다. 디스크 캐시가 남아 있다면 인터넷에서 다시 다운로드할 필요는 없을 수 있지만, 메모리로 읽고 리소스를 준비하는 작업은 다시 발생할 수 있습니다.

이처럼 거의 연달아 동일 에셋이나 번들을 해제하고 다시 로드하는 현상을 에셋 처닝(Asset Churn)이라고 합니다. Unity의 공식 메모리 관리 문서에도 공통 텍스처를 쓰는 두 머티리얼을 교체하는 사례가 나옵니다.

반대로 B의 로딩이 성공할 때까지 A의 참조를 유지하면 S를 필요로 하는 구역이 사라지지 않습니다. B가 준비되면 화면과 게임 상태를 전환한 뒤 A를 해제합니다.

| 단계 | A를 먼저 해제 | B를 먼저 확보 |
|---|---|---|
| 시작 | A, S | A, S |
| 전환 도중 | A 해제, S 언로드 가능 | A, B, S |
| 완료 | B, S | B, S |
| S의 논리적 의존성 수 | 1 → 0 → 1 | 1 → 2 → 1 |

비용도 있습니다. A의 고유 데이터가 12 MiB, B가 20 MiB, S가 32 MiB라고 가정합시다. 번들 메타데이터, 임시 버퍼, GPU 업로드, 압축 해제 비용 등은 제외한 단순 데이터 크기입니다.

| 상태 | 데이터 크기 |
|---|---:|
| A만 사용 | 44 MiB |
| B만 사용 | 52 MiB |
| A와 B를 동시에 확보 | 64 MiB |

순차 방식이 각 언로드를 완전히 마친 뒤 로드한다면 이 모형의 최대 크기는 52 MiB입니다. 중첩 방식에서는 64 MiB가 필요하므로 12 MiB를 더 사용하는 대신 공통 데이터 32 MiB를 다시 준비하는 상황을 피할 수 있습니다. 실제 메모리 피크나 시간 절감량은 이 계산만으로 알 수 없습니다.

## Unity에서 참조를 넘겨주는 순서를 구현하기

아래는 Addressables 1.21 API와 Unity 코루틴을 사용하는 C# 예제입니다. 하나의 렌더러에서 A 머티리얼을 표시한 뒤 외부에서 요청할 때 B로 한 번 교체합니다. 초기 로드와 전환을 같은 컴포넌트에서 관리해 어떤 핸들을 누가 해제하는지 명확히 했습니다.

```csharp
using System.Collections;
using UnityEngine;
using UnityEngine.AddressableAssets;
using UnityEngine.ResourceManagement.AsyncOperations;

public sealed class MaterialHandoff : MonoBehaviour
{
    [SerializeField] private Renderer target;
    [SerializeField] private string keyA;
    [SerializeField] private string keyB;

    private AsyncOperationHandle<Material> current;
    private AsyncOperationHandle<Material> pending;
    private Material original;
    private bool ready;
    private bool switching;
    private bool switched;

    private IEnumerator Start()
    {
        original = target.sharedMaterial;
        current = Addressables.LoadAssetAsync<Material>(keyA);
        yield return current;

        if (current.Status != AsyncOperationStatus.Succeeded)
        {
            Debug.LogError("Load A failed");
            Release(ref current);
            yield break;
        }

        target.sharedMaterial = current.Result;
        ready = true;
    }

    public void RequestNext()
    {
        if (!ready || switching || switched || !isActiveAndEnabled)
            return;
        switching = true;
        StartCoroutine(SwitchToB());
    }

    private IEnumerator SwitchToB()
    {
        // A를 유지한 상태에서 B와 의존성을 확보합니다.
        pending = Addressables.LoadAssetAsync<Material>(keyB);
        yield return pending;

        if (pending.Status != AsyncOperationStatus.Succeeded)
        {
            Debug.LogError("Load B failed");
            Release(ref pending);
            switching = false;
            yield break; // 화면은 여전히 A를 사용합니다.
        }

        target.sharedMaterial = pending.Result;
        Release(ref current);

        // 복사는 새 참조 획득이 아니라 소유권 이전입니다.
        current = pending;
        pending = default;
        switched = true;
        switching = false;
    }

    private static void Release(
        ref AsyncOperationHandle<Material> handle)
    {
        if (handle.IsValid())
            Addressables.Release(handle);
        handle = default;
    }

    private void OnDestroy()
    {
        if (target != null && ready)
            target.sharedMaterial = original;
        Release(ref pending);
        Release(ref current);
    }
}
```

A와 B는 Addressable 머티리얼로 등록되어 있어야 하고, 공통 텍스처의 번들 배치도 의도한 대로 구성되어 있어야 합니다. 이 예제는 유효한 `target`과 원래 머티리얼이 별도로 관리되는 상황을 전제로 합니다. 컴포넌트가 살아 있는 동안 렌더러의 머티리얼을 다른 코드가 바꾸지 않고, 전환 도중 GameObject를 비활성화하지 않는 단순한 수명 모델입니다. 중간 비활성화와 재활성화, 여러 연속 전환, 취소를 지원하려면 별도의 상태 기계와 정리 경로를 추가해야 합니다.

`pending`의 결과를 렌더러에 지정하고 나서야 `current`를 해제합니다. B 로딩이 실패해도 A를 계속 표시할 수 있습니다. 실패한 작업의 핸들도 해제해야 한다는 점은 [비동기 작업 핸들 문서](https://docs.unity.cn/Packages/com.unity.addressables%401.21/manual/AddressableAssetsAsyncOperationHandle.html)에 설명되어 있습니다.

프리팹에서도 같은 원리가 적용됩니다. `LoadAssetAsync<GameObject>` 결과를 일반 `Object.Instantiate`로 복제하면 복제본마다 Addressables 로드 참조를 자동으로 획득하는 것은 아닙니다. 모든 복제본의 사용이 끝날 때까지 원본 로드 참조를 보존하거나, `Addressables.InstantiateAsync`로 생성하고 이에 대응하는 `ReleaseInstance`를 사용하는 구조를 고려해야 합니다. [Unity의 InstantiateAsync API 문서](https://docs.unity.cn/Packages/com.unity.addressables%401.21/api/UnityEngine.AddressableAssets.Addressables.InstantiateAsync.html)는 인스턴스와 작업 핸들의 추적 여부를 설명합니다.

## 어느 번들을 언제 유지할까요?

Addressables의 Profiler 모듈에서 A, B, S의 상태를 전환 구간에 맞춰 확인해 보세요. Released 상태는 해당 참조가 해제되었다는 의미이지 실제 메모리가 완전히 비었다는 증거는 아닙니다. 공통 번들이 해제됐다가 로드되는 이벤트와 실제 메모리 스냅샷을 함께 비교해야 합니다.

실제 측정은 동일한 플레이어 빌드와 같은 번들 캐시 조건에서 순차 방식과 중첩 방식을 각각 실행하는 것이 좋습니다. 전환 구간 프레임 시간, 로딩 완료까지의 시간, 최대 메모리 사용량을 기록하면 어떤 비용이 중요한지 판단할 수 있습니다. Editor에서 Asset Database를 바로 읽는 모드 대신 실제 번들을 사용하는 환경으로 확인해야 번들 수명 문제가 드러납니다.

메모리 예산이 부족하면 모든 구역을 미리 확보하는 방식은 적절하지 않습니다. 공통 의존성만 별도의 참조로 유지할 수 있는 설계인지, 자주 함께 쓰는 에셋의 번들 배치를 개선할 수 있는지 확인할 필요가 있습니다. 반대로 지나치게 작은 번들로 쪼개면 번들 수와 관리 비용이 늘어날 수 있습니다. `Resources.UnloadUnusedAssets`를 매 전환마다 호출하는 것도 프레임 지연을 유발할 수 있으므로 실제 측정을 근거로 결정합니다.

## 오늘 얻어갈 것

두 스테이지가 같은 텍스처를 쓰는데 다시 로드되는 이유는 그 텍스처를 보유한 번들의 참조가 전환 도중 잠시 사라질 수 있기 때문입니다. 다음 구역을 확보한 후 이전 구역을 해제하는 방식은 공통 의존성의 수명을 이어 주지만 동시에 필요한 메모리는 늘어납니다.

로드 호출과 해제 호출을 소유자별로 짝지어 기록하고, 전환 시점에 어떤 번들이 해제·재로드되는지 확인해 보세요. Profiler의 참조 상태와 실제 메모리 크기, 프레임 시간을 구분해서 측정하는 것이 중요합니다. 정답은 모든 에셋을 오래 유지하는 것이 아니라, 메모리 예산 안에서 필요한 참조를 필요한 기간 동안 유지하는 것입니다.

## 출처

- [Unity Addressables 1.21.21 — Memory management overview](https://docs.unity.cn/Packages/com.unity.addressables%401.21/manual/MemoryManagement.html): 번들 참조와 처닝, 메모리 해제의 관계.
- [Unity Addressables 1.21.21 — Asynchronous operation handles](https://docs.unity.cn/Packages/com.unity.addressables%401.21/manual/AddressableAssetsAsyncOperationHandle.html): 작업 핸들 수명 및 실패 시 해제.
- [Unity Addressables 1.21.14 — InstantiateAsync](https://docs.unity.cn/Packages/com.unity.addressables%401.21/api/UnityEngine.AddressableAssets.Addressables.InstantiateAsync.html): 인스턴스 작업과 추적.
- [Unity Addressables 1.21.14 — Addressables Profiler module](https://docs.unity.cn/Packages/com.unity.addressables%401.21/manual/ProfilerModule.html): 참조 상태와 로딩 상태의 관찰.

