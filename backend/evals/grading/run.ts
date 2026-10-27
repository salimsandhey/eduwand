// Grades labelled cases with the real grader and reports how close it gets to the teacher's marks,
// and how much it varies between repeated runs. Costs real AI usage - run it by hand:
//
//   npm run eval:grading            (3 runs per case)
//   npm run eval:grading -- --runs 5
//
// Re-run after any change to the prompt or rubric in src/lib/grading.ts.
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { aiProvider } from "../../src/lib/ai";
import { isClaudeConfigured } from "../../src/lib/llm/bedrock";

interface EvalCase {
  id: string;
  type?: string;
  prompt: string;
  verifiedAnswer?: string;
  maxMarks: number;
  answer: string;
  expectedMarks: number;
}

const TOLERANCE = 0.5;

async function main() {
  if (!isClaudeConfigured()) {
    console.error("AWS_BEARER_TOKEN_BEDROCK is not set - nothing to evaluate against.");
    process.exit(1);
  }
  const runsArg = process.argv.indexOf("--runs");
  const runs = runsArg >= 0 ? Math.max(1, Number(process.argv[runsArg + 1]) || 3) : 3;
  const { cases } = JSON.parse(fs.readFileSync(path.join(__dirname, "cases.json"), "utf8")) as { cases: EvalCase[] };

  let agree = 0;
  let unstable = 0;
  console.log(`${cases.length} cases x ${runs} runs\n`);
  for (const c of cases) {
    const marks: number[] = [];
    for (let i = 0; i < runs; i++) {
      const result = await aiProvider.gradeSubmission({
        questions: [{ id: "q", prompt: c.prompt, type: c.type }],
        answers: { q: c.answer },
        answerKey: c.verifiedAnswer ? [{ questionId: "q", verifiedAnswer: c.verifiedAnswer, marks: c.maxMarks }] : [],
      });
      marks.push(result.questionDetails[0]?.marksAwarded ?? 0);
    }
    const spread = Math.max(...marks) - Math.min(...marks);
    const ok = marks.every((m) => Math.abs(m - c.expectedMarks) <= TOLERANCE);
    if (ok) agree += 1;
    if (spread > 0) unstable += 1;
    console.log(`${ok ? "PASS" : "FAIL"}  ${c.id.padEnd(28)} expected ${c.expectedMarks}/${c.maxMarks}  got [${marks.join(", ")}]${spread > 0 ? "  (varies between runs)" : ""}`);
  }
  console.log(`\nAgree with the teacher (within ${TOLERANCE}) on every run: ${agree}/${cases.length}`);
  console.log(`Cases that varied between runs: ${unstable}/${cases.length}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
