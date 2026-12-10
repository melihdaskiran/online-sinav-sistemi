"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, errorMessage } from "./api";
import { catalogTopics, type Course } from "./catalog";
import { MutationFeedback, Panel, RequestFeedback, Table, useRequest, type FormState } from "./staff-ui";

const difficultyLabels = { easy: "Kolay", medium: "Orta", hard: "Zor" };
const optionLetters = ["A", "B", "C", "D", "E", "F"];

export type Question = {
  id: string;
  prompt: string;
  topic: string;
  topicId: string | null;
  archived: boolean;
  difficulty: keyof typeof difficultyLabels;
  options: string[];
  correctIndex: number;
};

function QuestionForm({ question, topics, onSaved, onCancel }: {
  question: Question | null;
  topics: ReturnType<typeof catalogTopics>;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [state, setState] = useState<FormState>({});
  const [optionCount, setOptionCount] = useState(question?.options.length ?? 4);
  const [correctIndex, setCorrectIndex] = useState(question?.correctIndex ?? 0);
  const promptInput = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (question) promptInput.current?.focus();
  }, [question]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state.pending) return;
    const form = event.currentTarget;
    const fields = new FormData(form);

    setState({ pending: true });
    try {
      await api<Question>(question ? `/questions/${encodeURIComponent(question.id)}` : "/questions", {
        method: question ? "PUT" : "POST",
        body: JSON.stringify({
          prompt: String(fields.get("prompt")).trim(),
          topicId: fields.get("topicId"),
          difficulty: fields.get("difficulty"),
          options: fields.getAll("options").map((option) => String(option).trim()),
          correctIndex,
        }),
      });
      form.reset();
      setOptionCount(4);
      setCorrectIndex(0);
      setState({});
      onSaved();
    } catch (error) {
      setState({ error: errorMessage(error) });
    }
  }

  if (!topics.length) return <p className="empty-state">Soru eklemek için Dersler ve konular bölümünde bir konu oluşturun.</p>;

  return (
    <form className="form-grid" onSubmit={save}>
      <label className="field">
        <span>Soru metni</span>
        <textarea ref={promptInput} rows={3} name="prompt" defaultValue={question?.prompt} minLength={3} maxLength={500} required />
      </label>
      <label className="field">
        <span>Konu seçimi</span>
        <select name="topicId" defaultValue={topics.some(({ id }) => id === question?.topicId) ? question?.topicId ?? "" : ""} required>
          <option value="">Konu seçin</option>
          {topics.map((topic) => <option key={topic.id} value={topic.id}>{topic.label}</option>)}
        </select>
      </label>
      <label className="field">
        <span>Zorluk</span>
        <select name="difficulty" defaultValue={question?.difficulty ?? "medium"}>
          {Object.entries(difficultyLabels).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Seçenek sayısı</span>
        <select value={optionCount} onChange={(event) => {
          const count = Number(event.currentTarget.value);
          setOptionCount(count);
          if (correctIndex >= count) setCorrectIndex(0);
        }}>
          {[2, 3, 4, 5, 6].map((count) => <option key={count}>{count}</option>)}
        </select>
      </label>
      {optionLetters.slice(0, optionCount).map((letter, index) => (
        <label key={letter} className="field">
          <span>{letter} seçeneği</span>
          <input name="options" defaultValue={question?.options[index]} maxLength={200} required />
        </label>
      ))}
      <label className="field">
        <span>Doğru seçenek</span>
        <select value={correctIndex} onChange={(event) => setCorrectIndex(Number(event.currentTarget.value))}>
          {optionLetters.slice(0, optionCount).map((letter, index) => (
            <option key={letter} value={index}>{letter}</option>
          ))}
        </select>
      </label>
      <MutationFeedback state={state} />
      <div className="button-row">
        <button className="button button-primary" type="submit" disabled={state.pending}>
          {state.pending ? "Kaydediliyor…" : question ? "Değişiklikleri kaydet" : "Soruyu ekle"}
        </button>
        {question && <button className="button button-secondary" type="button" onClick={onCancel} disabled={state.pending}>Vazgeç</button>}
      </div>
    </form>
  );
}

export function Questions() {
  const questions = useRequest<Question[]>("/questions");
  const courses = useRequest<Course[]>("/courses");
  const [state, setState] = useState<FormState>({});
  const [editing, setEditing] = useState<Question | null>(null);
  const bankHeading = useRef<HTMLHeadingElement>(null);
  const editTrigger = useRef<HTMLButtonElement>(null);
  const topics = courses.data ? catalogTopics(courses.data) : [];
  const topicLabels = new Map(topics.map(({ id, label }) => [id, label]));

  useEffect(() => {
    if (!editing) editTrigger.current?.focus();
  }, [editing]);

  function refreshBank(message: string) {
    setState({ success: message });
    questions.reload();
    bankHeading.current?.focus();
  }

  async function changeArchive(question: Question) {
    if (state.pending) return;
    const archived = !question.archived;
    setState({ pending: true });
    try {
      await api<Question>(`/questions/${encodeURIComponent(question.id)}/archive`, {
        method: "PATCH",
        body: JSON.stringify({ archived }),
      });
      refreshBank(archived ? "Soru arşivlendi." : "Soru arşivden çıkarıldı.");
    } catch (error) {
      setState({ error: errorMessage(error) });
    }
  }

  return (
    <div className="section-grid">
      <Panel title={editing ? "Soruyu düzenle" : "Yeni soru"} description="İki ila altı seçenek girin ve doğru cevabı işaretleyin.">
        {courses.data ? (
          <QuestionForm key={editing?.id ?? "new"} question={editing} topics={topics} onSaved={() => {
            editTrigger.current = null;
            refreshBank(editing ? "Soru güncellendi." : "Soru havuza eklendi.");
            setEditing(null);
          }} onCancel={() => setEditing(null)} />
        ) : <RequestFeedback {...courses} />}
      </Panel>
      <Panel title="Soru bankası" headingRef={bankHeading} description={questions.data ? `${questions.data.length} soru` : undefined}>
        <MutationFeedback state={state} />
        {questions.data ? (
          questions.data.length ? (
            <Table headings={["Soru", "Ders ve konu", "Zorluk", "Durum", "İşlemler"]}>
              {questions.data.map((question) => {
                const archiveLabel = question.archived ? "Arşivden çıkar" : "Arşivle";
                return (
                  <tr key={question.id}>
                    <th scope="row">
                      <details>
                        <summary>{question.prompt}</summary>
                        <ol type="A">
                          {question.options.map((option, index) => (
                            <li key={index}>{option}{index === question.correctIndex ? " (doğru)" : ""}</li>
                          ))}
                        </ol>
                      </details>
                    </th>
                    <td>{topicLabels.get(question.topicId ?? "") ?? question.topic}</td>
                    <td><span className="status-pill">{difficultyLabels[question.difficulty]}</span></td>
                    <td><span className={`status-pill${question.archived ? "" : " status-open"}`}>{question.archived ? "Arşivde" : "Etkin"}</span></td>
                    <td>
                      <div className="form-grid">
                        <button className="button button-secondary" type="button" disabled={!courses.data || state.pending || Boolean(editing)} aria-label={`${question.prompt}: Soruyu düzenle`} onClick={(event) => {
                          editTrigger.current = event.currentTarget;
                          setState({});
                          setEditing(question);
                        }}>Soruyu düzenle</button>
                        <button className="button button-secondary" type="button" disabled={state.pending || Boolean(editing)} aria-label={`${question.prompt}: ${archiveLabel}`} onClick={() => void changeArchive(question)}>{archiveLabel}</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </Table>
          ) : <p className="empty-state">Soru bankası boş.</p>
        ) : <RequestFeedback {...questions} />}
      </Panel>
    </div>
  );
}
