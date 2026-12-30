// The speech models, fetched once from whisper.cpp's own collection. Each address names an exact revision.
import { download as fetchOnce, have, type Download } from "@suite/desktop/download";
import type { Settings } from "./types.ts";
export type Model = Download;
export { have };
const FROM = "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/";
const model = (file: string, size: number, sha256: string): Model => ({ file, size, sha256, url: FROM + file });
export const MODELS: Record<Settings["model"], Model> = {
  accurate: model("ggml-large-v3-turbo-q5_0.bin", 574041195, "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2"),
  fast: model("ggml-small.en-q5_1.bin", 190098681, "bfdff4894dcb76bbf647d56263ea2a96645423f1669176f4844a1bf8e478ad30"),
};
export const download = (dir: string, m: Model, progress: (bytes: number) => void, signal?: AbortSignal) => fetchOnce(dir, m, progress, signal, "the speech model");
