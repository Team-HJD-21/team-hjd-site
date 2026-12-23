# 삼각형 개수는 그대로인데 왜 정점 셰이더의 작업량이 달라질까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## 같은 메시, 다른 GPU 작업

절차적으로 생성한 지형을 렌더링합니다. 정점과 삼각형 수, 재질, 드로우 콜 수가 똑같은데 인덱스 배열만 바꾸었을 때 정점 처리 비용이 달라질 수 있습니다. 삼각형의 모양은 그대로인데 왜 그럴까요?

정점 버퍼(Vertex Buffer)는 위치, 법선, UV처럼 정점에 필요한 속성을 담습니다. 인덱스 버퍼(Index Buffer)는 그 정점을 어떤 순서로 참조해 삼각형을 구성할지 지정합니다. 삼각형 리스트라면 연속한 인덱스 세 개가 한 삼각형을 구성합니다. 서로 인접한 삼각형은 같은 정점 번호를 참조할 수 있습니다.

정점 셰이더(Vertex Shader)는 입력 속성을 읽어 클립 공간 위치와 이후 단계에서 사용할 값을 계산합니다. 같은 드로우의 같은 인스턴스에서 동일한 정점을 다시 사용한다면 GPU가 이전 계산을 재사용할 기회가 생깁니다. 전통적인 설명에서는 변환 후 정점 캐시(Post-transform Cache)에 그 결과가 남아 있는 경우 다시 계산하지 않는다고 생각할 수 있습니다. [Khronos의 설명](https://wikis.khronos.org/opengl/Post_Transform_Cache)도 이러한 결과 재사용을 설명합니다.

다만 [meshoptimizer의 최신 공개 문서](https://github.com/zeux/meshoptimizer/blob/master/README.md#vertex-cache-optimization)는 현대 GPU의 재사용이 고정 크기 캐시 하나로 설명되지 않을 수 있으며, 인덱스에 따른 처리 그룹 구성과 셰이더 출력 등에도 영향을 받는다고 안내합니다. 오늘은 계산하기 쉬운 작은 캐시 모형으로 지역성을 먼저 이해해 보겠습니다.

## 두 사각형을 어떤 순서로 그릴까요?

서로 떨어진 두 사각형을 각각 두 개의 삼각형으로 나눕니다. 왼쪽에는 정점 0, 1, 2, 3, 오른쪽에는 4, 5, 6, 7이 있습니다. 각 삼각형 내부의 인덱스 순서는 그대로 유지합니다.

| 삼각형 | 인덱스 |
|---|---|
| A | 0, 1, 2 |
| B | 2, 1, 3 |
| C | 4, 5, 6 |
| D | 6, 5, 7 |

캐시의 용량이 정점 결과 3개이고 선입선출(First In, First Out, FIFO) 정책으로 동작한다고 가정합니다. 새로운 정점이 들어오면 가장 먼저 들어온 항목을 내보내고, 이미 존재하는 정점의 참조는 캐시 순서를 바꾸지 않습니다. 이 크기와 정책은 설명용 가정이지 실제 GPU의 명세가 아닙니다.

![두 사각형의 네 삼각형 A B C D를 교차 순서와 인접 순서로 참조했을 때 캐시 미스가 각각 12회와 8회 발생하는 비교.](assets/vertex-reuse.svg)

*직접 만든 개념도입니다. 캐시 3칸의 FIFO 모형을 계산한 결과이며 GPU 실측 자료가 아닙니다.*

A 다음 C를 처리하면 0, 1, 2가 모두 밀려납니다. 그 뒤 B에서 2와 1을 다시 요청하면 이미 캐시에 없으므로 다시 계산합니다. D도 같은 이유로 정점 세 개를 다시 처리합니다. 반대로 A 다음 B를 처리하면 2와 1이 남아 있어 새로 계산할 것은 3 하나뿐입니다. 오른쪽 사각형에서도 같은 일이 일어납니다.

| 삼각형 순서 | 각 단계의 미스 수 | 총 미스 |
|---|---|---:|
| A, C, B, D | 3, 3, 3, 3 | 12 |
| A, B, C, D | 3, 1, 3, 1 | 8 |

참조 순서만 바꾸었으므로 인덱스는 여전히 12개이고 고유 정점은 8개입니다. 캐시 미스가 정점 처리 한 번에 해당한다는 모형에서는 삼각형당 평균 변환 수(Average Cache Miss Ratio, ACMR)를 다음처럼 계산할 수 있습니다.

$$
ACMR = \frac{\text{cache misses}}{\text{triangle count}}
$$

교차 순서는 12 / 4 = 3.0, 인접 순서는 8 / 4 = 2.0입니다. 고유 정점당 평균 변환 수(ATVR)는 각각 12 / 8 = 1.5와 8 / 8 = 1.0입니다. 인접 순서의 미스 수는 이 모형에서 약 33.3% 감소했습니다. 프레임 시간도 같은 비율로 줄어든다는 뜻은 아닙니다.

## C++17로 재사용 횟수 계산하기

아래는 가상의 FIFO 캐시를 흉내 내는 독립 C++17 코드입니다. 실제 GPU를 측정하거나 최적 인덱스 순서를 찾는 알고리즘이 아닙니다. 배열 안에 유효한 캐시 항목을 삽입 순서대로 저장하고, 새로운 항목을 넣을 위치를 순환시킵니다.

```cpp
#include <array>
#include <cstddef>
#include <cassert>

std::size_t countMisses(const std::array<unsigned, 12>& indices)
{
    std::array<unsigned, 3> cache{};
    std::size_t used = 0, next = 0, misses = 0;

    for (unsigned v : indices) {
        bool hit = false;
        for (std::size_t i = 0; i < used; ++i) {
            if (cache[i] == v) {
                hit = true;
                break;
            }
        }
        if (hit) continue;

        ++misses;
        cache[next] = v;
        next = (next + 1) % cache.size();
        if (used < cache.size()) ++used;
    }
    return misses;
}

int main()
{
    const std::array<unsigned, 12> interleaved{
        0,1,2, 4,5,6, 2,1,3, 6,5,7
    };
    const std::array<unsigned, 12> adjacent{
        0,1,2, 2,1,3, 4,5,6, 6,5,7
    };
    assert(countMisses(interleaved) == 12);
    assert(countMisses(adjacent) == 8);
}
```

처음에는 used가 0이므로 배열의 초기값 0을 캐시 적중으로 처리하지 않습니다. 미스가 발생할 때만 next를 움직이므로 적중이 항목의 수명을 연장하는 LRU 방식과도 다릅니다. 캐시 크기를 키우면 교차 순서에서도 재사용할 수 있는 범위가 늘어납니다. 그래서 특정 크기 하나에서 얻은 최적 순서가 모든 하드웨어에서도 최선이라고 볼 수 없습니다.

## 실제 에셋 파이프라인에서는

[meshoptimizer 원저자의 2020년 글 Learning from data](https://zeux.io/2020/01/22/learning-from-data/)는 삼각형 순서를 선택하는 알고리즘의 점수 조정 문제를 다룹니다. 다음은 현재 공개 헤더에 정의된 실제 C++ API를 호출하는 예입니다. 이미 유효한 삼각형 리스트와 정점 배열이 존재하며 하나의 드로우 범위를 처리한다고 가정합니다.

```cpp
#include <meshoptimizer.h>
#include <vector>

void reorderTriangles(std::vector<unsigned>& indices,
                      std::size_t vertexCount)
{
    meshopt_optimizeVertexCache(
        indices.data(), indices.data(),
        indices.size(), vertexCount);
}
```

이 호출은 삼각형 순서를 재배치해 정점 처리 재사용을 개선하려고 합니다. 정점 버퍼 자체의 배치까지 바꾸는 정점 읽기 최적화(Vertex Fetch Optimization)는 별개입니다. 최종 인덱스 순서에 맞춰 정점 데이터를 재배치하고 대응하는 인덱스도 고치는 방식입니다. [공식 헤더](https://github.com/zeux/meshoptimizer/blob/master/src/meshoptimizer.h)는 드로우 범위가 여러 개라면 범위별로 정점 캐시 최적화를 호출하라고 안내합니다.

Unity 6.0에서도 [Mesh.OptimizeIndexBuffers](https://docs.unity.com/en-us/engine/6000.0/script-reference/unityengine/mesh/optimizeindexbuffers)로 절차적 메시의 인덱스 순서를 최적화할 수 있습니다. 일반 임포트 메시에는 Optimize Mesh 설정에 따른 최적화가 이미 적용될 수 있으므로 먼저 임포터 설정을 확인합니다. 복잡한 메시에서는 최적화 자체의 CPU 비용이 발생할 수 있어 매 프레임 호출할 기능은 아닙니다.

재배치에는 제약도 있습니다. 알파 블렌딩처럼 삼각형 순서가 결과에 영향을 주는 경우, 삼각형 번호를 별도 데이터의 키로 사용하는 경우에는 기존 의미를 유지하도록 추가 처리가 필요합니다. 위치가 같아도 UV 경계나 법선이 다른 정점은 함부로 합칠 수 없습니다. 또한 화면의 앞쪽 삼각형을 먼저 그려 픽셀의 중복 작업(Overdraw)을 줄이는 순서와 정점 재사용에 좋은 순서는 항상 일치하지 않습니다. 최적화할 때 한 지표만 보지 않는 이유입니다.

## 오늘 얻어갈 것

삼각형 수가 같아도 정점 참조 순서가 달라지면 정점 처리 결과를 재사용할 기회가 달라집니다. 인접 삼각형을 가까이 배치한 오늘의 FIFO 모형에서는 미스가 12회에서 8회로 줄었습니다. 실제 GPU의 재사용 구조와 비용은 다르므로 ACMR은 비교용 지표로 해석합니다.

코드에서는 최적화 전후의 삼각형 집합, 각 삼각형의 방향, 서브메시 범위와 정점 속성 대응이 유지되는지 검사합니다. 엔진에서는 임포트 단계 또는 절차적 메시 생성 직후에 최적화할지 결정합니다. GPU 프로파일러에서는 지원되는 경우 정점 셰이더 호출 통계, 정점 처리 시간, 픽셀 처리 비용과 GPU 프레임 시간을 같은 카메라와 재질에서 비교해 보세요. 호출 수가 줄어도 병목이 픽셀 처리에 있다면 체감 효과는 작을 수 있습니다.

## 출처

- [Khronos OpenGL Wiki — Post Transform Cache](https://wikis.khronos.org/opengl/Post_Transform_Cache): 전통적인 정점 처리 결과 재사용 모형.
- [Arseny Kapoulkine — Learning from data, 2020년 1월 22일](https://zeux.io/2020/01/22/learning-from-data/): 삼각형 순서 선택과 캐시 최적화 알고리즘.
- [meshoptimizer — README, master](https://github.com/zeux/meshoptimizer/blob/master/README.md): 현대 GPU 재사용의 차이, 정점 캐시·오버드로우·정점 읽기 최적화 순서.
- [meshoptimizer — 공개 API 헤더, master](https://github.com/zeux/meshoptimizer/blob/master/src/meshoptimizer.h): 함수 서명, 드로우 범위 및 정점 재배치 조건.
- [Unity 6.0 — Mesh.OptimizeIndexBuffers](https://docs.unity.com/en-us/engine/6000.0/script-reference/unityengine/mesh/optimizeindexbuffers): 메시 인덱스 최적화와 임포터 설정.

자료 확인일: 2026-12-23. FIFO 모형의 수치 예시는 계산 검증했으며 실제 GPU, Unity 에디터 및 meshoptimizer 라이브러리의 성능은 측정하지 않았습니다.
