import {
  evaluateStrategies,
  trainStrategy,
  type TrainingMessage,
  type WorkerRequest,
} from "./training.ts";

const send = (message: TrainingMessage) => self.postMessage(message);

self.onmessage = ({ data }: MessageEvent<WorkerRequest>) => {
  try {
    if ("kind" in data) {
      const { reports, games } = evaluateStrategies(data, (progress) => send({ type: "progress", progress }));
      send({ type: "evaluated", reports, games });
      return;
    }
    if (!data.candidate) throw new Error("Missing candidate");
    const result = trainStrategy({ ...data, fixedRoster: true }, (progress) =>
      send({ type: "progress", progress }),
    );
    send({ type: "done", result });
  } catch {
    send({ type: "error", error: "Training failed. Check your strategy. / 训练失败，请检查策略。" });
  }
};
