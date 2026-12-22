# 카탈로그 작성 원본

`scripts/build_catalog.py`가 이 디렉터리의 JSON 배열을 검증해 `src/data/`의 같은 이름 파일을 만듭니다. `src/data/`의 생성 파일은 직접 고치지 않습니다.

레코드 필드: `id`, `language`(python|c|cpp|html|javascript|typescript|java|css), `category`, `name`(오류 코드·클래스 이름), `messages`(로그에 그대로 나타나는 고유 조각), `title`, `cause`, `fix`, `bad`, `good`, `keywords`, `checks`, `sources`, `kind`(실행 방식), 선택 `expect`, `args`, `severity`, `spec_ids`, `note`, `applicability`, `lifecycle`.

`kind`가 `none`이면 실행하지 않은 항목(공식 정의 확인)이며 `note`에 사유를 적습니다.
