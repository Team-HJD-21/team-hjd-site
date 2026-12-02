# 박자마다 소리를 재생하는데 왜 음악은 점점 늦어질까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## 프레임이 늦어질 때 음악도 늦어져야 할까요?

리듬 게임에서 0.5초마다 메트로놈 소리를 내거나, 탐험 음악에서 전투 음악으로 박자에 맞춰 전환한다고 해 보겠습니다. Update에서 경과 시간을 검사하고 시간이 되면 AudioSource.Play를 호출하는 방식부터 떠올릴 수 있습니다. 그런데 시간이 지난 뒤 음악이 원래 박자에서 조금씩 벗어납니다. 프레임 시간이 일정해도 이런 일이 생길까요?

오늘은 한 박자가 0.5초인 음악을 예로 들어 게임의 프레임과 오디오의 시간축을 나누어 보겠습니다. 프레임이 일정하지 않을 때의 오차뿐 아니라, 다음 박자의 기준점을 어떻게 정하느냐에 따라 오차가 누적되는 이유까지 살펴봅니다.

## 오디오에는 별도의 시계가 있습니다

**샘플링 주파수(Sample Rate)**는 1초 동안 표현하는 오디오 샘플 프레임 수입니다. 48,000Hz의 경우 한 샘플 프레임은 약 20.83마이크로초에 해당합니다. 스테레오라면 샘플 프레임 하나에 왼쪽과 오른쪽 채널의 값이 함께 있습니다. 채널이 두 개라고 해서 시간이 두 배 빨리 흐르는 것은 아닙니다.

**DSP 시계(DSP Clock)**는 디지털 신호 처리(Digital Signal Processing) 시스템의 시간축입니다. Unity 6.0의 [AudioSettings.dspTime](https://docs.unity3d.com/6000.0/Documentation/ScriptReference/AudioSettings-dspTime.html)은 오디오 시스템이 처리한 샘플 수에 기반한 초 단위 double 값을 제공합니다. 화면을 갱신하는 Update의 호출 시점과는 다른 기준입니다.

오디오는 일정한 크기의 블록으로 처리하는 경우가 일반적입니다. 예를 들어 48kHz에서 512샘플 프레임은 약 10.67ms 분량입니다. 블록을 한꺼번에 계산하더라도 블록 내부의 어느 샘플부터 소리를 섞을지는 구분할 수 있습니다. 아래는 실제 Unity 내부 소스가 아닌 원리 설명용 의사 코드입니다.

```text
for each sample frame in current output block:
    if currentSampleFrame >= scheduledStart:
        mix source samples into output
```

이 모델에서 블록 크기와 이벤트의 시간 정밀도는 서로 다른 개념입니다. Unity의 [PlayScheduled](https://docs.unity3d.com/6000.0/Documentation/ScriptReference/AudioSource.PlayScheduled.html)는 DSP 시계의 특정 시각을 재생 시작점으로 지정할 수 있도록 합니다.

## 16ms 프레임에서 박자를 계산해 보겠습니다

템포는 120 BPM(Beats Per Minute), 즉 분당 120박입니다. 한 박자의 길이는 60 / 120 = 0.5초입니다. 첫 박자는 상대 시각 0에 맞춰 시작했고, 이후 Update가 정확히 16ms마다 호출된다고 가정합니다. 오디오 출력 지연은 제외하고, Play를 호출한 시각만 비교합니다. 실제 60FPS의 프레임 간격이나 Unity에서 측정한 값은 아닙니다.

먼저 박자가 올 때마다 마지막 호출 시각에 500ms를 더해 다음 목표를 정하는 방법입니다. 첫 목표 500ms는 프레임 사이에 있으므로 512ms에 호출합니다. 다음 목표를 512 + 500 = 1012ms로 잡으면 1024ms에 호출합니다. 다음은 1536ms입니다.

다른 방법은 시작점을 고정하는 것입니다. n번째 박자의 목표를 시작점 + n × 500ms로 계산합니다. 그러면 호출이 늦어도 다음 목표가 함께 밀리지는 않습니다.

| 박자 번호 | 목표 (ms) | 직전 호출 기준 (ms) | 고정 시작점 기준 (ms) |
| --- | ---: | ---: | ---: |
| 1 | 500 | 512 | 512 |
| 2 | 1000 | 1024 | 1008 |
| 3 | 1500 | 1536 | 1504 |

![박자별 직전 호출 기준 오차 12, 24, 36ms와 고정 시작점 기준 오차 12, 8, 4ms를 비교한 그래프](assets/beat-errors.svg)

*직접 제작한 개념도입니다. 16ms 간격으로 호출되는 가상 게임 루프의 시각 오차이며 실제 오디오 출력의 측정값이 아닙니다.*

직전 호출 기준은 매 박자마다 12ms가 누적됩니다. 고정 시작점 기준은 이 가정에서 16ms 미만으로 제한됩니다. 하지만 프레임이 크게 지연되면 고정 시작점 방식도 박자를 놓칠 수 있습니다. 두 번째 방식은 시간표의 누적 오차를 제거했을 뿐, 아직 오디오를 정확한 시각에 시작하는 것은 아닙니다.

48kHz라면 500ms는 24,000샘플 프레임, 12ms는 576샘플 프레임에 해당합니다. 세 번째 박자의 36ms는 1,728샘플 프레임입니다. 실제 출력 오차라고 단정할 수는 없지만 게임 루프에 의존한 요청의 차이를 오디오 시간 단위로 환산할 수 있습니다.

## 재생할 때가 아니라 재생할 시각을 전달합니다

다음은 Unity 6.0에서 네 개의 클릭 소리를 미리 예약하는 실제 C# 컴포넌트 예제입니다. Inspector에서 서로 다른 AudioSource 네 개와 0.5초보다 짧은 클릭 AudioClip을 지정합니다. 클릭에는 사전 로딩된 PCM 데이터를 가정합니다. 이 예제는 네 박자만 재생하고 자동 반복하지 않으며 각 소스는 이 컴포넌트가 단독으로 사용합니다.

```csharp
using UnityEngine;

public sealed class FourBeatSchedule : MonoBehaviour
{
    [SerializeField] private AudioSource[] voices;
    [SerializeField] private AudioClip click;
    private bool scheduled;

    private void Start()
    {
        if (click == null || voices == null || voices.Length != 4)
            return;
        for (int i = 0; i < voices.Length; ++i)
        {
            if (voices[i] == null) return;
            for (int j = 0; j < i; ++j)
                if (voices[i] == voices[j]) return;
        }

        const double beatSeconds = 60.0 / 120.0;
        double start = AudioSettings.dspTime + 0.5;

        for (int i = 0; i < voices.Length; ++i)
        {
            AudioSource voice = voices[i];
            voice.Stop();
            voice.clip = click;
            voice.loop = false;
            voice.pitch = 1f;
            voice.spatialBlend = 0f;
            voice.PlayScheduled(start + i * beatSeconds);
        }
        scheduled = true;
    }

    private void OnDisable()
    {
        if (!scheduled) return;
        foreach (AudioSource voice in voices)
            if (voice != null) voice.Stop();
        scheduled = false;
    }
}
```

AudioSource의 Play On Awake는 미리 꺼 주세요. 예제는 한 번만 실행하는 Start의 동작을 이용하므로 비활성화 후 다시 활성화하는 반복 스케줄러는 아닙니다. 네 소스가 같은 클릭을 참조해도 같은 소스의 재생 요청을 덮어쓰지는 않습니다.

예를 들어 Start에서 읽은 dspTime이 10.0이면 시작점은 10.5초이고 네 박자의 예약 시각은 10.5, 11.0, 11.5, 12.0초입니다. 실제 예약 시점은 모두 Start 안에 있지만 시작 시각은 서로 다릅니다. 게임의 다음 Update가 언제 호출되는지를 기다리지 않아도 됩니다.

0.5초는 준비 여유의 예시이지 모든 기기와 오디오 파일에 충분하다는 보장이 아닙니다. Unity 공식 문서는 PlayScheduled를 프레임률에 독립적인 음악 연결에 권장하며, 특히 스트리밍 클립을 읽고 준비할 시간을 확보해야 한다고 설명합니다. 이미 지난 시각으로 예약하면 과거의 소리를 되살릴 수 없습니다.

## 반복 음악에서는 얼마나 미리 예약해야 할까요?

무한히 이어지는 음악에 모든 박자의 소스를 생성하는 것은 적절하지 않습니다. **선행 예약(Look-ahead Scheduling)**은 앞으로 일정 시간 안에 시작해야 하는 이벤트만 준비하는 방식입니다. Update는 재생을 직접 결정하는 대신 예약할 다음 이벤트가 선행 시간창 안에 들어왔는지 확인합니다. 예약된 이벤트의 시작 시각은 최초의 음악 시간표에서 계산합니다.

두 소스를 번갈아 사용해 음악 클립을 이어 붙이는 구조라면 재사용할 소스가 이전 구간 재생을 마친 상태인지 확인해야 합니다. 선행 시간이 구간 길이보다 길거나 음원에 꼬리가 있으면 단순한 두 소스 교대만으로 충분하지 않을 수 있습니다. 소스 풀 크기와 음원의 실제 길이, 전환 방식은 함께 설계해야 합니다.

프레임 지연 때문에 예약 기회를 놓치는 경우도 정의해야 합니다. 메트로놈이라면 이미 지난 박자를 건너뛰고 다음 유효한 박자를 찾는 방법이 있습니다. 전투 음악이라면 다음 마디의 시작으로 전환을 미룰 수 있습니다. 모든 과거 이벤트를 한꺼번에 재생하는 것이 올바른 복구는 아닙니다.

선행 시간이 너무 짧으면 로딩이나 메인 스레드 지연에 취약합니다. 너무 길면 플레이어의 변화에 반응할 여지가 줄어듭니다. 예약 시각을 늦게 바꾸는 것도 항상 가능하지는 않으므로 반응성과 안정성을 함께 고려해야 합니다.

## 오늘 얻어갈 것

처음 질문의 답은 두 부분입니다. 직전 호출 시각을 다음 박자의 시작점으로 삼으면 작은 지연이 계속 누적됩니다. 고정된 시작점으로 시간표를 계산하면 누적 오차는 막을 수 있지만, 프레임에서 직접 소리를 시작하는 한 프레임 호출 오차는 남습니다. DSP 시계 위에 시작 시각을 미리 예약하면 두 시간축을 분리할 수 있습니다.

실제로는 각 이벤트의 목표 DSP 시각과 예약 호출 당시의 dspTime을 기록하고 그 차이가 충분히 양수인지 검사하세요. Unity의 Audio Profiler에서 DSP CPU와 Streaming CPU를 분리해 살펴보면 오디오 처리 부담과 스트리밍 부담을 구별하는 데 도움이 됩니다. 의도적으로 프레임 지연을 주고 동일한 클릭 음원의 출력 파형을 녹음하여 시작 간격을 비교해 보세요. 위 가상 수치와 실제 오디오 장치의 지연은 구분해야 합니다.

리듬 게임의 입력 판정과 화면 표시에서는 출력 장치의 버퍼 및 입력 지연 보정도 별도로 필요합니다. DSP 시각은 음악의 시간표를 만드는 기준이지 스피커에서 소리가 들린 순간을 직접 측정하는 시계는 아닙니다.

## 출처

- [Unity 6.0 — AudioSettings.dspTime](https://docs.unity3d.com/6000.0/Documentation/ScriptReference/AudioSettings-dspTime.html), 샘플 기반 시간축.
- [Unity 6.0 — AudioSource.PlayScheduled](https://docs.unity3d.com/6000.0/Documentation/ScriptReference/AudioSource.PlayScheduled.html), 절대 재생 시각과 준비 시간.
- [Unity 6.0 — Audio Profiler module reference](https://docs.unity3d.com/6000.0/Documentation/Manual/ProfilerAudio.html), DSP와 스트리밍 처리량 분석.

공식 문서는 2026-12-02 확인했습니다.
