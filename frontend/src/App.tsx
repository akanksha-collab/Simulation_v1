import { useState } from "react";
import { postGenerate } from "./api";
import type { GenerateRequest, GenerateResponse } from "./types";
import { InputForm } from "./components/InputForm";
import { ResultView } from "./components/ResultView";
import { Loading } from "./components/Loading";

export default function App() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<GenerateResponse | null>(null);
  const [request, setRequest] = useState<GenerateRequest | null>(null);

  async function handleSubmit(payload: GenerateRequest) {
    setLoading(true);
    setError(null);
    setData(null);
    setRequest(payload);
    try {
      const res = await postGenerate(payload);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  function reset() {
    setData(null);
    setRequest(null);
    setError(null);
  }

  return (
    <div className="app">
      <header className="app-header">
        <h1>Audience Persona Research</h1>
        <p className="subtitle">
          Web-researched audience analysis &rarr; archetypes &rarr; personas &rarr; questions
        </p>
      </header>

      <main className="app-main">
        {!data && !loading && (
          <InputForm onSubmit={handleSubmit} error={error} />
        )}
        {loading && <Loading />}
        {data && !loading && (
          <ResultView data={data} request={request} onReset={reset} />
        )}
      </main>
    </div>
  );
}
