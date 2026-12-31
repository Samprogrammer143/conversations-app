import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterAll } from "vitest";

/** A separate home for each suite. Never discover chats or repositories on the host PC. */
export function sampleHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "sample-chats-"));
  afterAll(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 4 }));
  const claudeDir = path.join(home, ".claude");
  const projectsDir = path.join(claudeDir, "projects");
  const syncDir = path.join(home, "sync");
  const repoDir = path.join(syncDir, "repo");
  const files: string[] = [];
  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  write(path.join(repoDir, "_devices", "desk.json"), JSON.stringify({ name: "Desk", engine: 6 }));
  for (let i = 0; i < 12; i++) {
    const sessionId = randomUUID();
    const project = i % 2 ? "harbour" : "garden";
    const cwd = path.join(home, project);
    fs.mkdirSync(cwd, { recursive: true });
    const dir = path.join(repoDir, project, sessionId);
    const timestamp = new Date(Date.UTC(2026, 0, 1, 12, i)).toISOString();
    const title = `Test plan for ${project} ${i}`;
    const meta = { project, sessionId, title, updatedAt: timestamp, lastMessageAt: timestamp, lastPushedFrom: "Desk",
      gitRemote: `https://git.example.invalid/demo/${project}.git`, machines: { Desk: { cwd, lastPushAt: timestamp } } };
    const uuid = randomUUID();
    const prompt = { sessionId, cwd, timestamp, uuid, parentUuid: null, type: "user", promptSource: "typed", message: { role: "user", content: title } };
    const reply = { sessionId, cwd, timestamp, uuid: randomUUID(), parentUuid: uuid, type: "assistant",
      message: { role: "assistant", model: "sample", content: [{ type: "text", text: "Check the layout." }] } };
    const text = JSON.stringify(prompt) + "\n" + JSON.stringify(reply) + "\n";
    const local = path.join(projectsDir, cwd.replace(/[^A-Za-z0-9]/g, "-"), sessionId + ".jsonl");
    write(local, text);
    files.push(local);
    write(path.join(dir, "transcript.jsonl"), text);
    write(path.join(dir, "meta.json"), JSON.stringify(meta));
  }
  return { home, claudeDir, projectsDir, repoDir, syncDir, files };
}
