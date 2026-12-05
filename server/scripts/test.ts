import {mastra_test} from "./test/mastra_test.js"

const TEST_PROVIDER = 'deepseek';
const TEST_MODEL = 'deepseek-flash';

mastra_test(TEST_PROVIDER, TEST_MODEL).catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
