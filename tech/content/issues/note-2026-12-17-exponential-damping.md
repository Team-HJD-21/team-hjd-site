# 같은 Lerp인데 왜 120 FPS에서는 카메라가 더 빠르게 따라올까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## 같은 카메라 설정인데 조작감이 달라집니다

플레이어가 순간적으로 10m 떨어진 곳으로 이동했을 때 카메라가 부드럽게 따라오도록 만들었습니다. 매 프레임 현재 위치에서 목표 위치까지 남은 거리의 10%만 이동하게 했는데, 30 FPS에서는 카메라가 느긋하고 120 FPS에서는 거의 즉시 따라붙습니다. 같은 1초가 흘렀는데 왜 결과가 달라질까요?

선형 보간(Linear Interpolation, Lerp)은 두 값 사이에서 지정한 비율에 해당하는 값을 구합니다. Unity의 [Vector3.Lerp](https://docs.unity3d.com/ja/current/ScriptReference/Vector3.Lerp.html)는 비율을 0부터 1 사이로 제한합니다. 시작점과 끝점을 고정하고 시간에 따라 비율을 증가시키면 일정한 시간 안에 이동하는 데 사용할 수 있습니다. 반면 현재 위치를 매번 새로운 시작점으로 삼으면 남은 거리의 일정 비율을 줄이는 동작이 됩니다. 오늘은 두 번째 경우를 다룹니다.

## 매 프레임의 10%와 1초의 10%는 다릅니다

목표는 움직이지 않는다고 가정하고 현재 위치를 x, 목표를 b, 남은 오차를 e = b - x라고 하겠습니다. 보간 가중치 a로 갱신하면 새 위치는 x + a(b - x)입니다. 따라서 갱신 후의 오차는 (1 - a)e입니다.

a가 0.1이라면 첫 프레임에는 10m 중 1m를 이동해 9m가 남고, 다음 프레임에는 0.9m를 이동해 8.1m가 남습니다. n번 반복하면 오차는 다음과 같습니다.

$$
e_n=e_0(1-a)^n
$$

1초 동안 30회 갱신했을 때와 120회 갱신했을 때는 지수가 다릅니다. 아래 표는 실제 카메라 측정이 아닌 이 식을 계산한 값입니다.

| 초당 갱신 횟수 | 고정 가중치 0.1의 1초 후 오차(m) | 반감기 0.5초의 1초 후 오차(m) |
|---:|---:|---:|
| 30 | 0.423912 | 2.500 |
| 60 | 0.017970 | 2.500 |
| 120 | 0.000032 | 2.500 |

고정 가중치를 사용하면 프레임이 많을수록 더 많은 비율을 제거합니다. 단순히 가중치에 deltaTime을 곱해도 정확한 해는 아닙니다. 예를 들어 초당 계수 2에 대해 0.5초씩 두 번 갱신하면 매번 가중치가 1이지만, 0.25초씩 네 번 갱신하면 가중치는 0.5라서 오차의 1/16이 남습니다. 큰 프레임 간격에서 가중치가 1을 넘으면 Unity의 Lerp는 목표로 즉시 이동합니다.

## 프레임 수가 아니라 시간으로 오차를 줄입니다

지수 감쇠(Exponential Damping)는 남은 오차가 현재 크기에 비례하여 감소하는 모델입니다. 목표가 일정할 때 반감기(Half-life) h를 0.5초로 정하면 0.5초마다 남은 오차가 절반이 됩니다. 임의의 시간 간격 dt에 대해 남길 비율은 2의 (-dt/h)제곱입니다.

$$
e(t+\Delta t)=e(t)2^{-\Delta t/h}
$$

Lerp의 가중치는 없애는 비율이므로 다음 식을 사용합니다.

$$
a=1-2^{-\Delta t/h}=1-\exp(-\lambda\Delta t),\qquad \lambda=\frac{\ln 2}{h}
$$

여기서 감쇠 계수 lambda의 단위는 초의 역수입니다. 0.5초를 한 번에 처리하든 0.2초와 0.3초로 나누든 남는 비율의 곱은 0.5입니다. 지수의 덧셈 법칙 덕분에 목표가 일정하고 같은 시간이 흐른다면 시간 분할에 의존하지 않습니다. 1초 후 남은 거리는 10 × 0.5 × 0.5 = 2.5m입니다. 이는 연속 시간의 1차 미분 방정식 de/dt = -lambda × e의 정확한 시간 갱신에 해당합니다.

![고정 0.1 가중치의 30, 60, 120 FPS 곡선과 반감기 0.5초의 공통 오차 곡선. 세 프레임률의 반감기 모델은 1초에서 2.5m에 도달합니다.](assets/damping-curves.svg)

*직접 제작한 개념도. 목표가 고정된 상태에서 초기 오차 10m를 가정했습니다. 고정 가중치 곡선은 실제 각 프레임에서의 오차를 점 사이 직선으로 연결했으며, 반감기 모델은 연속 시간 해를 나타냅니다. 실제 엔진 성능 측정 자료는 아닙니다.*

2016년 3월 7일 Rory Driscoll의 [Frame Rate Independent Damping using Lerp](https://www.rorydriscoll.com/2016/03/07/frame-rate-independent-damping-using-lerp/)는 같은 시간 기반 감쇠를 남길 비율과 지수 함수로 설명합니다. [Godot 4.5의 보간 문서](https://docs.godotengine.org/en/4.5/tutorials/math/interpolation.html)도 프레임 간격을 단순히 곱하는 방식과 지수 가중치를 구분합니다. 이 글은 반감기를 직접 조절하는 예제로 원리를 적용합니다.

## Unity 카메라 코드에 적용합니다

Unity 6.0의 MonoBehaviour에 부착하는 실제 C# 예제입니다. 추적 대상과 월드 좌표 기준 오프셋을 Inspector에서 지정한다고 가정합니다. 위치만 제어하며 회전과 벽 충돌은 다루지 않습니다.

```csharp
using UnityEngine;

public sealed class HalfLifeCamera : MonoBehaviour
{
    [SerializeField] Transform target;
    [SerializeField] Vector3 offset = new Vector3(0, 5, -8);
    [SerializeField, Min(0.001f)] float halfLife = 0.5f;

    void LateUpdate()
    {
        if (target == null) return;

        float h = Mathf.Max(0.001f, halfLife);
        float dt = Time.deltaTime;
        float weight = 1f - Mathf.Pow(0.5f, dt / h);
        Vector3 desired = target.position + offset;
        transform.position = Vector3.Lerp(
            transform.position, desired, weight);
    }
}
```

[Unity 6.0 LateUpdate 문서](https://docs.unity3d.com/ja/6000.0/ScriptReference/MonoBehaviour.LateUpdate.html)는 일반 Update가 끝난 후 카메라 추적을 처리하는 사용법을 설명합니다. Time.deltaTime은 엔진이 제공하는 프레임 간격입니다. 일시정지 중에도 움직이는 UI 카메라라면 프로젝트의 시간 정책에 맞춰 비스케일 시간 사용을 별도로 결정합니다. 큰 프레임 간격에서 보간 비율이 커지는 것은 이 모델의 의도된 동작이며 최대 이동 거리나 순간이동 정책은 별개입니다.

수치 검산은 30, 60, 120개의 균일한 시간 구간과 0.1, 0.4, 0.05, 0.45초의 불균일한 구간을 사용했습니다. 각각 1초가 지난 시점의 오차는 부동소수점 허용 오차 안에서 2.5m였습니다. Unity 에디터에서의 실제 실행은 수행하지 않았습니다.

## 정확히 같은 결과가 나오는 범위

이 식이 보장하는 것은 목표가 변하지 않는 구간에서의 시간 분할 독립성입니다. 움직이는 대상을 매 프레임 한 번씩 샘플링하면 서로 다른 프레임률에서 관찰하는 목표 위치가 달라질 수 있습니다. 목표가 구간 안에서 움직이는데도 고정된 것으로 가정한다면 정확한 연속 궤적이 아닙니다. 물리 틱과 렌더 프레임의 불일치나 입력 지연도 이 함수만으로 해결되지 않습니다.

반감기는 감쇠 속도를 이해하기 쉬운 단위지만 도착 시각을 의미하지는 않습니다. 이상적인 수학 모델에서는 오차가 점차 작아질 뿐 유한한 시간에 정확히 0이 되지는 않습니다. 게임에서 정지 처리가 필요하다면 적절한 거리 허용 오차로 스냅할 수 있습니다. 목표를 일정 시간 안에 반드시 도달해야 하는 연출이라면 고정된 시작점과 끝점, 경과 시간의 비율로 보간하는 방식이 더 적합합니다. 급격한 속도 변화까지 제어해야 한다면 별도의 속도 상태를 갖는 스프링 모델도 고려할 수 있습니다.

## 오늘 얻어갈 것

현재 위치를 매 프레임 시작점으로 사용하는 Lerp는 남은 거리의 비율을 줄입니다. 고정 가중치는 초당 호출 횟수가 바뀌면 감쇠량도 바뀌지만, 반감기 0.5초로 계산한 지수 가중치는 목표가 고정된 경우 1초 후 항상 초기 오차의 1/4을 남깁니다.

프레임 제한을 30, 60, 120으로 바꾸고 목표를 고정한 뒤 누적 deltaTime과 남은 거리를 함께 기록해 보세요. 프레임별 이동량만 비교하지 말고 동일한 누적 시간에서 오차를 비교하는 것이 핵심입니다. 움직이는 목표에서는 목표 샘플 시점과 실제 카메라 위치도 함께 그려서 추적 지연과 물리 보간 문제를 구분합니다.

## 출처

- [Rory Driscoll — Frame Rate Independent Damping using Lerp](https://www.rorydriscoll.com/2016/03/07/frame-rate-independent-damping-using-lerp/), 2016년 3월 7일, 시간 기반 감쇠 유도.
- [Godot 4.5 — Interpolation](https://docs.godotengine.org/en/4.5/tutorials/math/interpolation.html), 지수 가중치와 프레임률 독립성.
- [Unity — Vector3.Lerp](https://docs.unity3d.com/ja/current/ScriptReference/Vector3.Lerp.html), 선형 보간의 가중치 제한.
- [Unity 6.0 — MonoBehaviour.LateUpdate](https://docs.unity3d.com/ja/6000.0/ScriptReference/MonoBehaviour.LateUpdate.html), 카메라 갱신 순서.
- [Unity 6.0 — Time.deltaTime](https://docs.unity3d.com/kr/current/ScriptReference/Time-deltaTime.html), 프레임 시간의 정의.

자료 확인일: 2026-12-17. 예제 수치는 독립 계산했으며 실제 Unity 실행과 성능 측정은 하지 않았습니다.
