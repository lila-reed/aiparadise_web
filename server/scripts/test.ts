import {mastra_test} from "./test/mastra_test.js"

mastra_test('deepseek').catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
