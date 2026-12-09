# 카메라를 움직였더니 왜 캐릭터 뒤에 잔상이 남을까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## 화면을 부드럽게 만든 설정이 잔상을 남깁니다

검은 벽 앞을 밝은 캐릭터가 달리는 장면입니다. 멈춰 있을 때 매끈했던 윤곽이 카메라를 돌리자 희미하게 끌립니다. 계단 현상을 줄이려고 켠 **시간적 안티앨리어싱(Temporal Anti-Aliasing, TAA)**은 왜 이전 장면을 화면에 남길까요?

TAA는 매 프레임 화면의 샘플 위치를 픽셀보다 조금씩 이동하고, 여러 프레임에서 모은 결과를 합칩니다. 지금 프레임 하나로는 흰색과 검은색 중 하나로만 찍힐 수 있는 경계도, 여러 위치에서 샘플하면 어느 색이 픽셀을 얼마나 덮었는지 더 잘 추정할 수 있습니다. 문제는 움직이는 화면에서 어떤 과거 샘플을 가져올지입니다. [Yang·Liu·Salvi의 TAA 조사 논문](https://research.nvidia.com/labs/rtr/publication/yang2020survey/)은 이 과정을 샘플 누적과 이력 검증으로 나눕니다.

## 먼저 지난 프레임의 위치를 찾습니다

TAA가 저장한 이전 프레임의 합성 결과를 **이력(History)**이라고 합니다. 현재 픽셀이 가리키는 표면이 지난 프레임의 어느 위치에 있었는지 찾아 이력을 가져오는 과정이 **재투영(Reprojection)**입니다.

간단히 x축만 보겠습니다. 캐릭터 표면의 한 점이 지난 프레임의 `x = 116`에서 현재 프레임의 `x = 120`으로 움직였습니다. 예제에서는 **모션 벡터(Motion Vector)**를 `현재 위치 - 이전 위치`로 정의하므로 벡터는 `+4`픽셀입니다. 그러면 현재 `x = 120`이 가져올 이력은 `120 - 4 = 116`입니다. 지난 프레임의 `x = 120`을 그대로 읽으면 당시 그 자리에 있던 다른 표면의 색을 가져올 수 있습니다. 실제 엔진에서는 벡터의 부호와 픽셀·UV 단위를 사용하는 버퍼 규칙에 맞춰 확인하세요. [Unity URP의 모션 벡터 문서](https://docs.unity.com/en-us/engine/6000.0/manual/cameras/urp/motion-vectors/motion-vectors)에도 TAA가 이 벡터를 요청하는 예가 나옵니다.

이제 캐릭터가 지나가며 벽이 드러난 픽셀을 생각해 볼까요? 지난 프레임에도 같은 벽의 화면상 좌표는 계산할 수 있습니다. 하지만 그 좌표에 캐릭터가 벽을 가리고 있었다면 저장된 이력은 캐릭터의 색입니다. 이렇게 가려졌던 표면이 드러나는 경우를 **가림 해제(Disocclusion)**라고 합니다. 좌표를 계산하는 과정과 가져온 값이 지금 표면에 맞는지 판단하는 과정이 모두 필요합니다.

## 밝기 하나로 잔상이 얼마나 남는지 계산합니다

새로 드러난 벽의 현재 밝기가 `0.20`, 주변의 현재 픽셀 밝기가 `0.18`에서 `0.25`라고 하겠습니다. 재투영한 이력에 밝은 캐릭터의 값 `0.85`가 들어 있습니다. 이력에 90% 비중을 주면 상황에 따라 결과가 이렇게 바뀝니다.

| 처리 | 실제로 섞는 이력값 | 결과 밝기 |
|---|---:|---:|
| 그대로 누적 | 0.85 | 0.785 |
| 현재 이웃의 범위로 제한 | 0.25 | 0.245 |
| 가림 해제가 검출되어 이력 폐기 | 사용하지 않음 | 0.200 |

![현재 밝기 0.20과 과거 밝기 0.85를 합칠 때 무검사 0.785, 범위 제한 0.245, 이력 폐기 0.200을 비교한 개념도](assets/history-blend.svg)

*세 경우의 밝기를 위 예제로 직접 계산한 개념도입니다. 실제 엔진의 화면이나 성능 측정값을 나타내지 않습니다.*

첫 줄의 계산은 `0.20 × 0.10 + 0.85 × 0.90 = 0.785`입니다. 지금은 검은 벽인데 밝은 캐릭터의 흔적이 대부분 남습니다. 둘째 줄은 과거 값 `0.85`를 이웃 최대치 `0.25`로 자른 뒤 같은 비율로 섞습니다. 검은 벽에 훨씬 가까워지지만 아직 밝기가 `0.045` 높습니다. 셋째 줄은 표면이 바뀌었다는 판단이 선 경우라서 현재 밝기만 씁니다.

```cpp
#include <algorithm>

float resolveBrightness(float current, float history,
                        float neighborhoodMin, float neighborhoodMax,
                        bool historyUsable) {
    if (!historyUsable) return current;
    const float bounded = std::clamp(history, neighborhoodMin, neighborhoodMax);
    return current * 0.10f + bounded * 0.90f;
}
```

이 C++17 예제는 이웃에서 구한 최솟값이 최댓값 이하라고 가정합니다. 두 범위 값과 `historyUsable`은 이미 계산하였으므로 함수 안에서는 밝기 하나만 합칩니다. 실제 구현은 여러 색 성분과 깊이, 모션 벡터를 다루며 이력 비중도 장면에 따라 달라질 수 있습니다. 이웃에 밝은 경계와 어두운 배경이 같이 있으면 허용 범위가 넓어져 과거 색이 그대로 남을 수도 있습니다.

## 어디를 보면 원인을 좁힐 수 있을까요?

카메라만 움직이는 장면과 캐릭터만 움직이는 장면을 따로 녹화해 보세요. 가능하면 모션 벡터 버퍼에서 캐릭터가 실제로 이동한 윤곽에 벡터가 있는지 확인합니다. 이전 좌표가 화면 밖으로 나가거나 카메라가 순간 이동했을 때는 그 이력을 이어 쓸 근거가 부족합니다. 벡터가 정상인 영역에서도 전경이 지나간 벽에만 잔상이 남는다면, 가림 해제를 판단하는 조건과 해당 영역의 이력 비중을 살펴볼 수 있습니다.

이력 비중을 낮추면 잔상은 빠르게 사라지지만 반짝이는 가는 선이나 경계는 다시 떨릴 수 있습니다. 화면 전체에서 비중을 한 번에 줄이기 전에, 어느 픽셀이 잘못된 이력을 읽고 있는지 디버그 뷰로 확인하면 원인을 더 작게 좁힐 수 있습니다. [Unity URP의 모션 벡터 문제 해결 문서](https://docs.unity.com/en-us/engine/6000.7/manual/cameras/urp/motion-vectors/troubleshooting)도 벡터가 부정확하거나 빠진 영역이 잔상을 만들 수 있다고 설명합니다.

## 오늘 얻어갈 것

TAA의 잔상을 좁히려면 먼저 이전 프레임의 **어디를 읽었는지**, 그다음 그곳의 값이 **지금도 쓸 만한지**를 확인합니다. 모션 벡터는 첫 질문에 답합니다. 가림 해제 검사와 이웃 밝기 범위는 두 번째 질문을 판단하는 재료입니다. 밝은 물체가 어두운 배경을 가로지르는 작은 장면이면 두 부분을 나눠 살펴보기 좋습니다.

## 출처

- [Lei Yang, Shiqiu Liu, Marco Salvi — A Survey of Temporal Antialiasing Techniques](https://research.nvidia.com/labs/rtr/publication/yang2020survey/), 2020년, 재투영·이력 검증·누적.
- [Unity Editor 6000.0 — Introduction to motion vectors in URP](https://docs.unity.com/en-us/engine/6000.0/manual/cameras/urp/motion-vectors/motion-vectors), URP에서 모션 벡터를 사용하는 기능.
- [Unity Editor 6000.7 — Troubleshooting motion vectors in URP](https://docs.unity.com/en-us/engine/6000.7/manual/cameras/urp/motion-vectors/troubleshooting), 벡터 누락과 화면 잔상 진단.
