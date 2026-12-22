// Results never become calls directly. The native router selects one candidate
// from the current grants on each round, even after inspecting an earlier result.
const limit = 12000;
function resultState(output) {
  if (!output.trim()) return "empty";
  return output.endsWith("…（已截断）") || Array.from(output).length > limit
    ? "incomplete"
    : "available";
}

function feedback(steps, done, cloud) {
  const recent = [];
  let budget = 6000;
  for (let i = done.length - 1; i >= 0; i--) {
    const task = done[i].privateGoal ? "已处理敏感结果" : steps[i].task;
    budget -= task.length + 32;
    if (budget < 0) break;
    const { state, exported } = done[i];
    recent.push({ number: i + 1, task, state, ...(exported && { exported }) });
  }
  const latest = done.at(-1);
  // For remote models, try deciding from success metadata before asking
  // permission to disclose private content, especially on the last step.
  const results =
    latest.state === "available" && !(cloud && latest.sensitive)
      ? [{ number: done.length, output: latest.output }]
      : [];
  return { recent: recent.reverse(), results };
}

function readInputs(numbers, done, message) {
  let length = 0;
  return numbers.map((number) => {
    const row = done[number - 1];
    if (!Number.isSafeInteger(number) || !row) throw Error(message.invalid);
    if (row.state === "empty") throw Error(message.empty);
    length += Array.from(row.output).length;
    if (row.state === "incomplete" || length > limit)
      throw Error(message.large);
    return { number, output: row.output };
  });
}

function operation(choice) {
  if (choice.kind === "workspace") return [choice.kind, choice.name, choice.args];
  return [choice.kind, choice.skill, choice.tag, choice.name, choice.useShared];
}

function canonical(_, value) {
  if (!value || Array.isArray(value) || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, value[key]]),
  );
}

async function fingerprint(data) {
  const bytes = new TextEncoder().encode(JSON.stringify(data, canonical));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

function attempt(choice, inputs) {
  return JSON.stringify([
    operation(choice),
    choice.task.trim().replace(/\s+/g, " ").toLowerCase(),
    inputs.map((x) => x.output).sort(),
  ]);
}

export async function runSteps({
  resume,
  save = async () => {},
  first,
  decide,
  ask,
  query,
  current,
  request,
  review,
  progress,
  cloud,
  message,
}) {
  const done = [...(resume?.done || [])],
    steps = [...(resume?.steps || [])],
    attempts = new Set(),
    confirmed = new Set();
  // A model may keep renaming an identical read. Check its actual outcome
  // as well as the proposed task, without limiting productive iterations.
  const observations = new Set();
  let stagnant = 0;
  for (const [i, item] of done.entries()) {
    const step = steps[i];
    attempts.add(attempt(step, readInputs(step.inputs, done, message)));
    if (item.fingerprint) confirmed.add(item.fingerprint);
    stagnant =
      item.observation && observations.has(item.observation) ? stagnant + 1 : 0;
    if (item.observation) observations.add(item.observation);
  }
  // Only pre-execution decisions can ask. Keep the same execution stack,
  // completed outputs and one-time approval records while waiting for input.
  let clarifications = [...(resume?.clarifications || [])];
  async function clarify(result, retry) {
    while (result?.kind === "ask") {
      const { question } = result;
      if (
        typeof question !== "string" ||
        !question.trim() ||
        question.length > 1000 ||
        Object.keys(result).some((key) => key !== "kind" && key !== "question")
      )
        throw Error(message.invalid);
      await save({ type: "ask", question });
      if (!current()) return;
      const answer = await ask(question);
      if (!current() || !answer) return;
      if (typeof answer !== "string" || !answer.trim() || answer.length > 1500)
        throw Error(message.invalid);
      await save({ type: "reply", answer: answer.trim() });
      if (!current()) return;
      clarifications = [...clarifications, { question, answer: answer.trim() }];
      progress({ clarifications });
      result = await retry();
    }
    return result;
  }
  async function choose(context, initial) {
    const resume = () => decide(context, clarifications);
    return clarify(initial ?? (await resume()), resume);
  }
  if (!resume?.choice && steps.at(-1)?.kind === "workspace" && !steps.at(-1).more)
    return done;
  let pending = resume?.choice;
  let choice = pending || (done.length ? null : await choose(undefined, first));
  if (!choice && !done.length) return;
  while (current()) {
    const index = done.length,
      number = index + 1;
    const allowed = new Set();
    let privateGoal = !!pending && !!resume.privateGoal;
    if (index && !pending) {
      progress({
        steps: steps.slice(),
        done: done.slice(),
        index,
        deciding: true,
      });
      const context = feedback(steps, done, cloud);
      choice = await choose(context);
      if (!current() || !choice) return;
      if (choice.kind === "inspect") {
        const inputs = readInputs(choice.inputs, done, message);
        privateGoal = inputs.some((x) => done[x.number - 1].sensitive);
        if (cloud && privateGoal) {
          if (
            !(await review({ index, inputs, inspecting: true })) ||
            !current()
          )
            return;
          inputs.forEach((x) => allowed.add(x.number));
        }
        // The model gets one read pass per decision, not an open-ended
        // loop of requests for the same data without executing anything.
        const results = readInputs(
          [...context.results.map((x) => x.number), ...choice.inputs],
          done,
          message,
        );
        choice = await choose({ recent: context.recent, results });
        if (!current() || !choice) return;
      }
      if (choice.kind === "done") return done;
      if (stagnant >= 3) throw Error(message.repeat);
    }
    if (
      !["skill", "plugin", "text", "workspace"].includes(choice.kind) ||
      !choice.task ||
      !Array.isArray(choice.inputs)
    )
      throw Error(message.invalid);
    if (!pending)
      await save({ type: "step", choice, privateGoal: !!privateGoal });
    pending = null;
    if (!current()) return;
    steps.push(choice);
    progress({
      steps: steps.slice(),
      done: done.slice(),
      index,
      deciding: false,
    });
    const inputs = readInputs(choice.inputs, done, message);
    const key = attempt(choice, inputs);
    if (attempts.has(key)) throw Error(message.repeat);
    attempts.add(key);
    if (choice.kind === "workspace") {
      // Preparation only reads state. The narrowly scoped mutation closure
      // stays in this renderer and is never serialized into task history.
      const plan = await request(choice, "workspace");
      if (!current()) return;
      let output = plan.output;
      if (plan.apply) {
        const proof = await fingerprint(operation(choice));
        if (confirmed.has(proof)) throw Error(message.repeat);
        if (!(await review({ index, workspace: plan.details })) || !current()) return;
        await save({ type: "running", fingerprint: proof });
        if (!current()) {
          await save({ type: "ready" });
          return;
        }
        confirmed.add(proof);
        output = await plan.apply();
      }
      if (typeof output !== "string" || !output.trim()) throw Error(message.invalid);
      const result = { output, state: resultState(output), sensitive: true, privateGoal };
      await save({ type: "result", result });
      done.push(result);
      progress({ done: done.slice() });
      if (!choice.more) return done;
      if (number >= 24) throw Error(message.repeat);
      continue;
    }
    const privateInputs = inputs.some((x) => done[x.number - 1].sensitive);
    const needsConsent = inputs.filter(
      (x) => done[x.number - 1].sensitive && !allowed.has(x.number),
    );
    if (cloud && needsConsent.length) {
      if (!(await review({ index, inputs })) || !current()) return;
    }
    async function call(action, fields, proof) {
      // A plan may itself run an unprivileged operation. Commit the marker
      // before dispatch and clear it only on a known response.
      if (action === "plan" || action === "confirm") {
        await save({ type: "running", fingerprint: proof || "" });
        if (!current()) {
          await save({ type: "ready" });
          return;
        }
      }
      const reply = await request(choice, action, fields);
      if (reply?.pending || reply?.needsFolder) await save({ type: "ready" });
      return reply;
    }
    const skill = choice.kind === "skill";
    const prepare = () =>
      call(choice.kind === "text" ? "transform" : "plan", {
        ...(clarifications.length ? { clarifications } : {}),
        query,
        step: { number, task: choice.task, inputs },
        mode: "model",
        interactive: true,
      });
    let result = await clarify(await prepare(), prepare);
    if (!result) return;
    if (skill && result.needsFolder) {
      if (!current()) return;
      const picked = await call("folder");
      if (!current() || !picked?.path) return;
      result = await call("plan", {
        mode: "manual",
        entry: result.entry,
        args: result.args,
        access: result.needsFolder,
        folder: picked.path,
      });
    }
    if (!result) return;
    const sensitive = privateGoal || privateInputs || !!result.pending;
    const requiresApproval = !!result.pending;
    if (result.pending) {
      const pending = result;
      const fields = skill
        ? {
            entry: pending.entry,
            args: pending.args,
            folder: pending.folder,
            access: pending.access,
            network: pending.network,
            external: pending.external,
            binaries: pending.binaries,
          }
        : { arguments: pending.arguments };
      const identity = await fingerprint([operation(choice), fields]);
      const repeated = confirmed.has(identity);
      if (
        repeated ||
        !current() ||
        !(await review({ index, pending })) ||
        !current()
      ) {
        await call("cancel", { nonce: pending.nonce }).catch(() => {});
        if (repeated) throw Error(message.repeat);
        return;
      }
      confirmed.add(identity);
      result = await call(
        "confirm",
        {
          nonce: pending.nonce,
          confirmed: true,
          ...fields,
        },
        identity,
      );
      if (!result) return;
    }
    if (
      result.pending ||
      result.needsFolder ||
      typeof result.output !== "string"
    )
      throw Error(message.invalid);
    if (result.exitCode !== undefined && result.exitCode !== 0)
      throw Error([message.failed, result.output].filter(Boolean).join("\n"));
    const output = result.output;
    const state = resultState(output);
    const observation = requiresApproval
      ? null
      : await fingerprint([
          operation(choice),
          result.entry,
          result.args,
          output,
        ]);
    stagnant =
      !requiresApproval && observations.has(observation) ? stagnant + 1 : 0;
    if (!requiresApproval) observations.add(observation);
    const item = { output, state, sensitive, privateGoal, observation };
    // Share a successful save's format only. Its full path stays in the private result.
    if (skill && requiresApproval && ["pptx", "png"].includes(result.exported))
      item.exported = result.exported;
    await save({ type: "result", result: item });
    done.push(item);
    progress({ done: done.slice() });
    if (!current()) return;
  }
}
