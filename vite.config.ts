import { defineConfig } from 'vite'

export default defineConfig(({ isSsrBuild }) => isSsrBuild ? {} : {
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'python-catalog', test: /\/src\/data\/python(?:-hierarchy)?\.json$/ },
            { name: 'html-catalog', test: /\/src\/data\/(?:html|nu-types)\.json$/ },
            { name: 'native-catalog', test: /\/src\/data\/(?:c|cpp|native)\.json$/ },
          ],
        },
      },
    },
  },
})
