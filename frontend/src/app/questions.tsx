"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { api, errorMessage } from "./api";
import { AiQuestions } from "./ai-questions";
import { catalogTopics, type Course } from "./catalog";
import { MutationFeedback, Panel, RequestFeedback, searchText, useRequest, type FormState } from "./staff-ui";

const difficultyLabels = { easy: "Kolay", medium: "Orta", hard: "Zor" };
const optionLetters = ["A", "B", "C", "D", "E", "F"];
const emptyFilters = { query: "", scope: "", difficulty: "", archive: "" };
const pageSize = 20;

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
    <form className="form-grid question-builder" onSubmit={save}>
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
      <div className="option-settings">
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
      </div>
      {optionLetters.slice(0, optionCount).map((letter, index) => (
        <label key={letter} className="field option-field" data-correct={index === correctIndex}>
          <span>{letter}<span className="sr-only"> seçeneği</span></span>
          <Input name="options" placeholder={`${letter} seçeneği`} defaultValue={question?.options[index]} maxLength={200} required />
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
        <Button type="submit" disabled={state.pending}>
          {state.pending ? "Kaydediliyor…" : question ? "Değişiklikleri kaydet" : "Soruyu ekle"}
        </Button>
        {question && <Button variant="outline" onClick={onCancel} disabled={state.pending}>Vazgeç</Button>}
      </div>
    </form>
  );
}

export function Questions({ currentUserId }: { currentUserId: string }) {
  const questions = useRequest<Question[]>("/questions");
  const courses = useRequest<Course[]>("/courses");
  const [state, setState] = useState<FormState>({});
  const [editing, setEditing] = useState<Question | null>(null);
  const [filters, setFilters] = useState(emptyFilters);
  const [page, setPage] = useState(1);
  const bankHeading = useRef<HTMLHeadingElement>(null);
  const bankSearch = useRef<HTMLInputElement>(null);
  const formHeading = useRef<HTMLHeadingElement>(null);
  const editTrigger = useRef<HTMLButtonElement>(null);
  const { topics, topicLabels, topicCourses } = useMemo(() => {
    const topics = catalogTopics(courses.data ?? []);
    const topicLabels = new Map(topics.map(({ id, label }) => [id, label]));
    const topicCourses = new Map<string, string>();
    for (const course of courses.data ?? []) {
      for (const topic of course.topics) topicCourses.set(topic.id, course.id);
    }
    return { topics, topicLabels, topicCourses };
  }, [courses.data]);
  const indexedQuestions = useMemo(() => (questions.data ?? []).map((question) => {
    const topicLabel = topicLabels.get(question.topicId ?? "") ?? question.topic;
    return { question, topicLabel, search: searchText(`${question.prompt} ${topicLabel}`) };
  }), [questions.data, topicLabels]);
  const query = searchText(filters.query.trim());
  const matches = indexedQuestions.filter(({ question, search }) => {
    const topicId = question.topicId ?? "";
    const courseId = topicCourses.get(topicId);
    return search.includes(query)
      && (!filters.scope || filters.scope === `course:${courseId}` || filters.scope === `topic:${topicId}`)
      && (!filters.difficulty || question.difficulty === filters.difficulty)
      && (!filters.archive || question.archived === (filters.archive === "archived"));
  });
  const pageCount = Math.max(1, Math.ceil(matches.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const visibleQuestions = matches.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  useEffect(() => {
    if (!editing) editTrigger.current?.focus();
  }, [editing]);

  function changeFilter(key: keyof typeof emptyFilters, value: string) {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(1);
  }

  function resetFilters() {
    setFilters(emptyFilters);
    setPage(1);
  }

  function changePage(next: number) {
    setPage(next);
    bankHeading.current?.focus();
  }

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
    <div className="form-grid question-workspace">
      <header className="section-heading-row">
        <div className="page-heading"><h1>Soru bankası</h1></div>
        <div className="button-row">
          <AiQuestions currentUserId={currentUserId} topics={topics} onSaved={(count) => {
            resetFilters();
            refreshBank(`${count} soru bankaya eklendi.`);
          }} />
          <Button disabled={Boolean(editing)} onClick={() => formHeading.current?.focus()}>
            <Plus size={18} aria-hidden="true" /> Yeni soru
          </Button>
        </div>
      </header>
      <div className="section-grid">
        <Panel title="Sorular" headingRef={bankHeading}>
          <MutationFeedback state={state} />
          {questions.data ? (
            questions.data.length ? (
              <div className="form-grid">
                <div className="question-filters">
                  <label className="field">
                    <span>Soru ara</span>
                    <Input ref={bankSearch} type="search" placeholder="Soru metni veya konu" value={filters.query}
                      onChange={(event) => changeFilter("query", event.target.value)} />
                  </label>
                  <label className="field">
                    <span>Ders veya konu</span>
                    <select value={filters.scope} onChange={(event) => changeFilter("scope", event.target.value)}>
                      <option value="">Tüm ders ve konular</option>
                      {courses.data?.map((course) => (
                        <optgroup key={course.id} label={course.name}>
                          <option value={`course:${course.id}`}>{course.name} · Tüm konular</option>
                          {course.topics.map((topic) => <option key={topic.id} value={`topic:${topic.id}`}>{topic.name}</option>)}
                        </optgroup>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Zorluk filtresi</span>
                    <select value={filters.difficulty} onChange={(event) => changeFilter("difficulty", event.target.value)}>
                      <option value="">Tüm zorluklar</option>
                      {Object.entries(difficultyLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </label>
                  <label className="field">
                    <span>Arşiv durumu</span>
                    <select value={filters.archive} onChange={(event) => changeFilter("archive", event.target.value)}>
                      <option value="">Tüm durumlar</option>
                      <option value="active">Etkin</option>
                      <option value="archived">Arşivde</option>
                    </select>
                  </label>
                </div>
                <p className="muted exam-list-count" role="status">
                  {matches.length === questions.data.length ? `${matches.length} soru` : `${matches.length} / ${questions.data.length} soru`}
                </p>
                {visibleQuestions.length ? (
                  <div className="exam-management-list">
                    {visibleQuestions.map(({ question, topicLabel }) => {
                      const archiveLabel = question.archived ? "Arşivden çıkar" : "Arşivle";
                      return (
                        <article key={question.id} className="managed-exam question-card" data-editing={editing?.id === question.id}>
                          <h3>{question.prompt}</h3>
                          <p className="muted">{topicLabel}</p>
                          <div className="button-row">
                            <Badge variant="info">{difficultyLabels[question.difficulty]}</Badge>
                            <Badge variant={question.archived ? "secondary" : "success"}>{question.archived ? "Arşivde" : "Etkin"}</Badge>
                          </div>
                          <details>
                            <summary>Seçenekler ve doğru cevap</summary>
                            <ol type="A">
                              {question.options.map((option, index) => (
                                <li key={index}>{option}{index === question.correctIndex && <strong> (doğru)</strong>}</li>
                              ))}
                            </ol>
                          </details>
                          <div className="button-row">
                            <Button variant="outline" size="compact" disabled={!courses.data || state.pending || Boolean(editing)}
                              aria-label={`${question.prompt}: Soruyu düzenle`} onClick={(event) => {
                                editTrigger.current = event.currentTarget;
                                setState({});
                                setEditing(question);
                              }}>Soruyu düzenle</Button>
                            <Button variant="ghost" size="compact" disabled={state.pending || Boolean(editing)}
                              aria-label={`${question.prompt}: ${archiveLabel}`} onClick={() => void changeArchive(question)}>{archiveLabel}</Button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                ) : (
                  <div className="question-empty">
                    <p className="muted">Bu filtrelere uyan soru bulunamadı.</p>
                    <Button variant="outline" onClick={() => { resetFilters(); bankSearch.current?.focus(); }}>Filtreleri temizle</Button>
                  </div>
                )}
                {pageCount > 1 && (
                  <nav className="question-pages" aria-label="Soru sayfaları">
                    <Button variant="outline" size="compact" disabled={currentPage === 1} onClick={() => changePage(currentPage - 1)}>Önceki</Button>
                    <span className="muted" role="status">{currentPage} / {pageCount}. sayfa</span>
                    <Button variant="outline" size="compact" disabled={currentPage === pageCount} onClick={() => changePage(currentPage + 1)}>Sonraki</Button>
                  </nav>
                )}
              </div>
            ) : <p className="empty-state">Soru bankası boş.</p>
          ) : <RequestFeedback {...questions} />}
        </Panel>
        <Panel title={editing ? "Soruyu düzenle" : "Yeni soru"} headingRef={formHeading} description="İki ila altı seçenek girin ve doğru cevabı işaretleyin.">
          {courses.data ? (
            <QuestionForm key={editing?.id ?? "new"} question={editing} topics={topics} onSaved={() => {
              editTrigger.current = null;
              if (!editing) resetFilters();
              refreshBank(editing ? "Soru güncellendi." : "Soru havuza eklendi.");
              setEditing(null);
            }} onCancel={() => setEditing(null)} />
          ) : <RequestFeedback {...courses} />}
        </Panel>
      </div>
    </div>
  );
}
