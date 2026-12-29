# 투명한 픽셀인데 왜 스프라이트 가장자리에 다른 색이 번질까요?

겜붕이의 노트 · by TeamHJD

<!-- article -->

## 보이지 않는 색이 보이는 순간

빨간색 이펙트 스프라이트를 검은 배경 위에 그립니다. 원본 크기에서는 깔끔한데 카메라를 움직이거나 스프라이트를 확대하니 가장자리에 보라색 선이 나타납니다. 투명한 영역에는 파란색 RGB가 남아 있지만 알파는 0입니다. 완전히 투명한 픽셀의 색은 화면에 기여하지 않아야 하지 않을까요?

텍스처를 읽는 단계와 읽어 온 색을 화면에 합성하는 단계의 순서에 답이 있습니다. 오늘은 두 텍셀만 사용해 문제를 재현하고, 사전 곱셈 알파(Premultiplied Alpha)가 왜 도움이 되는지 알아보겠습니다.

## RGB와 알파의 두 표현

텍셀(Texel)은 텍스처를 구성하는 한 칸입니다. RGBA 텍셀은 RGB 색 성분과 알파를 저장합니다. 이 글에서 알파는 불투명한 정도를 나타내는 0부터 1까지의 값이며, 모든 색 계산은 선형 광량 공간(Linear Light Space)에서 진행한다고 가정합니다.

직선 알파(Straight Alpha)는 원래 색과 알파를 별도로 저장합니다. 예를 들어 절반만 불투명한 빨강은 RGBA가 (1, 0, 0, 0.5)입니다. 사전 곱셈 알파는 RGB에 알파를 미리 곱해 (0.5, 0, 0, 0.5)로 저장합니다. 알파 자체는 바뀌지 않습니다.

이 구분은 [Microsoft Win2D의 공식 설명](https://learn.microsoft.com/en-us/windows/apps/develop/win2d/premultiplied-alpha)에서도 확인할 수 있습니다. 일반적인 비발광 색에서 알파가 0이라면 사전 곱셈 RGB도 0입니다. HDR이나 가산 효과처럼 별도의 표현 규약을 사용하는 경우는 여기서 제외하겠습니다.

## 두 텍셀의 중간을 읽어 보기

왼쪽 텍셀 A는 불투명한 빨강 (1, 0, 0, 1), 오른쪽 텍셀 B는 투명한 파랑 (0, 0, 1, 0)입니다. 텍스처 필터링(Texture Filtering)은 샘플 위치 주변의 텍셀을 가중합하여 읽을 값을 결정합니다. 두 텍셀의 정중앙에서는 두 값의 평균을 사용합니다. 실제 이중 선형 필터링(Bilinear Filtering)은 2차원에서 네 텍셀을 보간하지만, 이 예제는 한 축의 보간만 사용합니다.

먼저 직선 알파로 저장한 값들을 평균 내면 (0.5, 0, 0.5, 0.5)가 됩니다. 빨강과 파랑이 이미 섞였습니다. 검은 배경 위에 일반적인 알파 블렌딩을 하면 RGB에 0.5를 곱하므로 최종 색은 (0.25, 0, 0.25)입니다. 알파 0인 파랑이 간접적으로 합성 결과에 나타난 셈입니다.

반대로 필터링 전에 각 텍셀의 RGB에 알파를 곱하면 A는 그대로이고 B는 (0, 0, 0, 0)이 됩니다. 두 값을 평균 내면 (0.5, 0, 0, 0.5)입니다. 검은 배경에서는 이미 계산된 RGB 기여량 (0.5, 0, 0)을 그대로 사용합니다.

![불투명한 빨강과 완전히 투명한 파랑을 각각 직선 알파와 사전 곱셈 알파로 보간하고 검은 배경에 합성한 결과 비교.](assets/alpha-filtering.svg)

*직접 만든 개념도입니다. 수치는 선형 RGB이며 색 견본은 그 차이를 나타내는 sRGB 근사 표시입니다. 실제 GPU 캡처가 아닙니다.*

| 계산 단계 | 직선 알파 | 사전 곱셈 알파 |
|---|---|---|
| 저장된 B의 RGBA | (0, 0, 1, 0) | (0, 0, 0, 0) |
| 중간 샘플 RGBA | (0.5, 0, 0.5, 0.5) | (0.5, 0, 0, 0.5) |
| 검은 배경 합성 RGB | (0.25, 0, 0.25) | (0.5, 0, 0) |

검은 배경 대신 흰 배경을 사용하면 두 결과에 각각 (0.5, 0.5, 0.5)가 더해집니다. 따라서 (0.75, 0.5, 0.75)와 (1, 0.5, 0.5)가 됩니다. 배경이 바뀌어도 원치 않는 파랑 성분이 발생한 원인은 같습니다.

## 곱셈 순서와 합성 수식

색을 $C$, 알파를 $a$, 두 텍셀의 가중치를 $w_i$라고 합시다. 가중치 합은 1입니다. 직선 알파를 필터링한 다음 곱하면 색 기여량은 다음과 같습니다.

$$
P_{late}=\left(\sum_i w_i C_i\right)\left(\sum_i w_i a_i\right)
$$

반대로 각 텍셀에서 곱한 다음 필터링하면 다음 값이 나옵니다.

$$
P_{early}=\sum_i w_i C_i a_i
$$

두 값은 일반적으로 같지 않습니다. 앞 식에는 다른 텍셀의 색과 알파를 곱하는 항이 생기지만, 뒤 식은 각 텍셀의 기여량을 먼저 계산한 뒤 합칩니다. 따라서 텍스처 샘플을 얻은 프래그먼트 셰이더에서 뒤늦게 RGB에 알파를 곱해도 이미 섞인 파랑을 제거할 수 없습니다.

합성(Compositing)은 앞의 이미지와 뒤의 이미지를 결합하는 과정입니다. 1984년 Thomas Porter와 Tom Duff의 논문은 여러 합성 연산을 체계화했습니다. 그중 앞의 이미지를 뒤에 올리는 Source Over는 사전 곱셈 색 $P_s$, $P_b$와 알파 $a_s$, $a_b$를 사용하면 다음처럼 표현됩니다.

$$
P_o=P_s+P_b(1-a_s),\qquad a_o=a_s+a_b(1-a_s)
$$

[W3C Compositing and Blending Level 1](https://www.w3.org/TR/compositing-1/)의 Source Over 정의와 같습니다. 이 연산은 이상적인 산술에서 결합법칙을 만족하지만 앞뒤 순서를 바꾸어도 결과가 같은 교환법칙을 만족하지는 않습니다. 사전 곱셈 알파는 투명 물체의 정렬 문제까지 해결하는 기법은 아닙니다.

## C++17로 순서의 차이 검증하기

다음은 실제 컴파일 가능한 C++17 참조 코드입니다. GPU 샘플러 대신 두 텍셀의 가중 평균을 계산하며 합성 대상은 불투명한 검은색으로 고정합니다.

```cpp
#include <cassert>
#include <cmath>

struct Pixel {
    double r, g, b, a;
};

Pixel premultiply(Pixel p) {
    return {p.r*p.a, p.g*p.a, p.b*p.a, p.a};
}

Pixel mix(Pixel x, Pixel y, double t) {
    const double s = 1.0 - t;
    return {s*x.r+t*y.r, s*x.g+t*y.g,
            s*x.b+t*y.b, s*x.a+t*y.a};
}

bool equal(Pixel x, Pixel y) {
    auto near = [](double a, double b) {
        return std::abs(a-b) < 1e-12;
    };
    return near(x.r,y.r) && near(x.g,y.g)
        && near(x.b,y.b) && near(x.a,y.a);
}

int main() {
    const Pixel red{1,0,0,1}, hiddenBlue{0,0,1,0};
    auto late = premultiply(mix(red, hiddenBlue, 0.5));
    auto early = mix(premultiply(red),
                     premultiply(hiddenBlue), 0.5);
    assert(equal(late, {0.25,0,0.25,0.5}));
    assert(equal(early,{0.5,0,0,0.5}));

    for (int i=0; i<=100; ++i) {
        double t = i / 100.0;
        auto p = mix(premultiply(red),
                     premultiply(hiddenBlue), t);
        assert(equal(p, {1-t,0,0,1-t}));
    }
}
```

반환한 값의 RGB는 검은 배경에 대한 색 기여량입니다. 마지막 알파는 샘플의 알파이며 불투명 배경에 합성한 결과 알파는 1입니다. 마지막 반복문은 가중치를 0부터 1까지 바꾸어 투명한 파랑이 사전 곱셈 경로의 RGB에 기여하지 않는다는 사실을 검사합니다.

## Unity 셰이더와 에셋 파이프라인

[Unity 6.0 ShaderLab의 Blend 문서](https://docs.unity3d.com/kr/6000.0/Manual/writing-shader-blending-modes.html)는 두 가지 출력 규약에 대응하는 블렌드 상태를 제공합니다. 다음은 완전한 셰이더가 아니라 Pass 안에 넣는 실제 ShaderLab 상태 구문의 예입니다.

```shaderlab
Blend SrcAlpha OneMinusSrcAlpha
```

이는 직선 RGB를 불투명 배경에 합성할 때 적합합니다. 투명 렌더 타겟의 알파까지 Source Over에 맞추려면 RGB와 알파의 소스 계수를 별도로 지정합니다.

```shaderlab
Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
```

반면 셰이더가 이미 사전 곱셈된 RGBA를 출력한다면 다음 상태를 사용합니다.

```shaderlab
Blend One OneMinusSrcAlpha
```

소스 RGB에 알파를 다시 곱하지 않는 것이 핵심입니다. 반대로 직선 RGB를 그대로 출력하면서 이 상태를 사용하면 투명한 텍셀도 색을 더할 수 있습니다. 텍스처의 저장 규약, 샘플링, 셰이더 출력, 블렌드 계수를 하나의 계약으로 맞춰야 합니다.

사전 곱셈 텍스처를 직접 준비한다면 RGB를 선형 값으로 디코딩한 뒤 알파를 곱하고 밉맵(Mipmap)을 해당 표현으로 필터링합니다. sRGB 텍스처로 저장할 경우 곱셈이 끝난 RGB를 다시 sRGB로 인코딩하고 알파는 선형으로 유지합니다. 이미 사전 곱셈된 샘플에 색조와 페이드 알파를 적용할 때도 페이드 알파를 RGB와 알파 양쪽에 반영해야 합니다. 엔진이 자동으로 같은 변환을 하는지 확인하여 이중 곱셈을 피하세요.

기존 직선 알파 에셋을 유지해야 한다면 다른 선택도 있습니다. Unity 6.0의 [TextureImporterSettings.alphaIsTransparency](https://docs.unity3d.com/cn/6000.0/ScriptReference/TextureImporterSettings-alphaIsTransparency.html)는 보이는 텍셀의 색을 완전히 투명한 영역으로 확장하여 필터링 경계의 색 번짐을 줄입니다. 이 기능은 사전 곱셈 변환과 다릅니다. 투명 영역의 RGB 데이터는 보존되지 않으므로 해당 채널을 다른 용도로 사용하는 텍스처에는 적용하면 안 됩니다. 이미 사전 곱셈된 텍스처에도 임의로 적용하지 않습니다.

## 오늘 얻어갈 것

투명한 픽셀의 색이 보이는 이유는 알파 합성 전에 텍스처 필터링에서 RGB가 섞이기 때문입니다. 각 텍셀의 색 기여량을 먼저 계산하면 투명한 색이 필터 결과에 끼어드는 것을 방지할 수 있습니다. 단순히 블렌드 상태를 바꾸거나 샘플링 뒤에 곱하는 것만으로는 같은 효과를 얻지 못합니다.

실제 프로젝트에서는 원본 RGBA, 임포터의 색 확장과 sRGB 설정, 각 밉 레벨, 프래그먼트 출력 및 Blend 상태를 순서대로 확인해 보세요. Unity Frame Debugger나 GPU 캡처에서 해당 드로우를 찾아 렌더 타겟의 합성 전후 값을 비교하고 검은색과 흰색 배경에서 가장자리의 색을 확인합니다. 압축 오차, 아틀라스 이웃 영역의 누출, 투명 정렬 등 별도의 원인도 구분해야 합니다.

## 출처

- [Thomas Porter, Tom Duff — Compositing Digital Images, SIGGRAPH 1984](https://dl.acm.org/doi/10.1145/800031.808606): 합성 연산의 원래 발표.
- [W3C — Compositing and Blending Level 1](https://www.w3.org/TR/compositing-1/): Source Over의 색과 알파 수식.
- [Microsoft Win2D — Premultiplied alpha](https://learn.microsoft.com/en-us/windows/apps/develop/win2d/premultiplied-alpha): 두 알파 표현, 필터링과 합성.
- [Unity 6.0 — ShaderLab Blend command](https://docs.unity3d.com/kr/6000.0/Manual/SL-Blend.html): 색 및 알파 계수의 별도 설정.
- [Unity 6.0 — 셰이더에서 블렌딩 모드 설정](https://docs.unity3d.com/kr/6000.0/Manual/writing-shader-blending-modes.html): 직선 및 사전 곱셈 알파의 블렌드 상태.
- [Unity 6.0 — TextureImporterSettings.alphaIsTransparency](https://docs.unity3d.com/cn/6000.0/ScriptReference/TextureImporterSettings-alphaIsTransparency.html): 투명 텍셀의 색 확장.

2026년 12월 29일 확인한 공식 자료를 바탕으로 구성했습니다. 도식과 수치 예제는 이 글을 위한 자체 모형입니다.
