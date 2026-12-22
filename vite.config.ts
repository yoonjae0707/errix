import { defineConfig } from 'vite'

export default defineConfig(({ isSsrBuild }) => isSsrBuild ? {} : {
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'python-catalog', test: /\/src\/data\/python(?:-hierarchy|-ext)?\.json$/ },
            { name: 'html-catalog', test: /\/src\/data\/(?:html|html-ext|http|nu-types)\.json$/ },
            { name: 'native-catalog', test: /\/src\/data\/(?:c|cpp|c-ext|cpp-ext|native)\.json$/ },
            { name: 'script-catalog', test: /\/src\/data\/(?:javascript|typescript)\.json$/ },
            { name: 'java-css-catalog', test: /\/src\/data\/(?:java|css)\.json$/ },
          ],
        },
      },
    },
  },
})
