# ERRIX

ERRIX는 Python, C, C++, HTML 오류의 원인과 해결 방법을 검색하는 학습 도구입니다. 전체 오류 로그와 검색어를 브라우저에서 처리합니다. 최근 열어 본 오류는 카탈로그 ID만 브라우저 저장소에 기록하며 화면에서 삭제할 수 있습니다.

## 개발

Node.js 24와 npm이 필요합니다. 기존 저장소 체크아웃에서 실행하세요.

```sh
npm ci
npm test
npm run build
npm run dev -- --host 127.0.0.1 --port 3000 --strictPort
```

`src/search/index.ts`의 `searchErrors(input, language?)`는 React 없이 사용할 수 있습니다. 결과 상태, 감지 언어, 오류 항목, 일치 유형과 선정 근거를 반환합니다. 정확 일치, 가중 문맥 일치, 제한된 Fuse.js 오타 제안 순서로 검색합니다. 복수 후보가 반환되는 경우 상태로 불확실성을 알립니다.

`src/data/`에 언어별 JSON과 데이터 버전이 있으며, 엔진 버전과 독립적으로 관리합니다. 데이터에는 오류명, 대표 메시지, 환경, 원인, 수정 방법, 전후 코드, 유사 표현과 출처가 들어 있습니다.

## 예제 검증

저장소에 작성한 오류 예제와 수정 예제를 CPython 3.12, GCC/G++ 14, Java 21 및 Nu Html Checker로 확인합니다. GCC 런타임 예제는 UBSan을 사용합니다. 아래 검증기는 저장소에 있는 예제만 다룹니다.

```sh
npm install --prefix ../scratch/errix-validator --ignore-scripts --no-audit --no-fund --save-exact vnu-jar@26.12.17
python3 scripts/verify_examples.py --vnu-jar ../scratch/errix-validator/node_modules/vnu-jar/build/dist/vnu.jar
```

## 배포

Vercel에서 Node.js 24를 선택합니다. `vercel.json`은 Vite 빌드와 `dist` 정적 출력을 지정합니다. 필수 런타임 변수는 없습니다. 로드된 페이지에서는 네트워크 없이 계속 검색할 수 있습니다.

자동 언어 감지는 진단 형식과 명시적 언어 표기에 기반합니다. 같은 링커 진단처럼 입력만으로 언어를 구분하기 어려운 경우 언어를 직접 선택할 수 있습니다.

## 데이터 조사

DEV-002의 언어별 카탈로그 수, 조사 기준, 미지원 진단, 예제 검증 및 성능 결과는 [오류 데이터 조사 보고서](docs/coverage/ERRIX-DEV-002.md)에 있다. Smart Fix 체크박스는 오류 상세를 연 동안만 유지된다.

`python3 scripts/survey_diagnostics.py --snapshot <조사 소스 디렉터리> --nu-batches <Nu JSON 디렉터리>`로 조사표를 다시 생성할 수 있다. 소스 디렉터리에는 보고서에 지정한 WHATWG `source` 파일을 `html` 이름으로, Nu 체크아웃을 `nu/`에, Clang `Diagnostic{Common,Driver,Frontend,Lex,Parse,Sema}Kinds.td`를 `clang-<범주>.td` 이름으로 둔다. GCC의 `gcc/c/{c-parser,c-typeck}.cc`, `gcc/cp/{parser,pt,typeck}.cc`, `libcpp/{lex,files}.cc`는 파일명에 `gcc-`를 붙여 같은 디렉터리에 둔다.

Nu 26.12.17 CLI의 `--format json`을 사용해 `nu/tests`의 `html`, `html-aria`, `html-its`, `html-math`, `html-rdfa`, `html-rdfalite`, `html-svg` 아래 HTML 파일을 배치로 실행한다. JSON stderr를 `nu-suite-*.json`으로 저장한다. 상태 1은 검사에서 오류가 발견되었음을 뜻한다.

성능 비교는 각 버전에서 `vite build --ssr src/search/index.ts --outDir <출력 디렉터리>`를 실행한 뒤, 두 번들의 경로를 `node scripts/benchmark_search.mjs <1.0 번들> <1.1 번들>`에 전달한다.

DEV-003의 버전 인식, 진단 정규화, 지원률과 실행 검증 사항은 [확충 및 버전 인식 보고서](docs/coverage/ERRIX-DEV-003.md)에 정리했다. 실행 환경 설정에서 도구, 도구 버전, 언어 표준, 운영체제를 저장할 수 있다.

## DEV-004 출시 준비

리뷰용 정적 운영 빌드는 아래와 같이 확인한다. Node.js 24, Vercel Vite 프레임워크 프리셋, 설치 명령 `npm ci`, 빌드 명령 `npm run build`, 출력 경로 `dist`를 사용한다. 별도 환경 변수나 서버는 필요 없다.

```sh
npm ci
npm test
npm run build
npm run preview -- --host 127.0.0.1 --port 4173
```

검색은 `/`, 탐색은 `/#explore`, 최근 기록은 `/#history`, 설정은 `/#settings`, 개별 오류는 예를 들어 `/#error/python-indexerror`에서 확인한다. 해시 경로라 정적 호스팅용 SPA 재작성 규칙이 필요 없다.

첫 온라인 방문에서는 서비스 워커가 현재 빌드의 HTML, JavaScript, CSS, 서체와 아이콘을 받아 검증한다. 설치가 완료되면 오프라인에서 새로고침과 상세 링크 접근이 가능하다. 새 배포는 별도 캐시에 전체 파일을 먼저 준비하고 이전 버전 탭이 닫힌 뒤 활성화한다. 새 워커 활성화 시 ERRIX의 이전 앱 캐시만 삭제한다. 검색어와 로그는 캐시나 영구 기록에 저장하지 않는다. 서비스 워커는 HTTPS 또는 localhost의 운영 빌드에서만 등록된다.

### 브라우저 검증 재현

Playwright 실행기는 앱 의존성에 포함하지 않는다. 별도로 준비한 `playwright-core`와 Chromium을 사용한다.

```sh
ERRIX_PLAYWRIGHT_PATH=/absolute/path/to/playwright-core/index.mjs \
CHROMIUM_PATH=/usr/bin/chromium \
node scripts/verify_ui.mjs http://127.0.0.1:4173/ ../scratch/errix-screenshots

ERRIX_PLAYWRIGHT_PATH=/absolute/path/to/playwright-core/index.mjs \
CHROMIUM_PATH=/usr/bin/chromium node scripts/verify_cache_update.mjs
```

진단 지원 범위, 검증 환경과 MSVC 관련 한계는 [DEV-003 보고서](docs/coverage/ERRIX-DEV-003.md)에, 디자인 토큰과 DEV-004 검증 결과는 [출시 준비 보고서](docs/ERRIX-DEV-004.md)에 있다.
