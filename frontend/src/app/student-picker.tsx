"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { studentEmailAddresses, type StudentGroup } from "./groups";
import { RequestFeedback, searchText, type useRequest } from "./staff-ui";

type GroupOptions = ReturnType<typeof useRequest<StudentGroup[]>>;
type GroupStudent = StudentGroup["students"][number];

export const maximumExamStudents = 200;
const resultsPerPage = 25;

export function normalizeStudentEmails(emails: Iterable<string>) {
  return new Set(Array.from(emails, (email) => email.trim().toLowerCase()).filter(Boolean));
}

export function groupStudentEmails(groups: StudentGroup[], groupIds: string[]) {
  return normalizeStudentEmails(
    groups.filter((group) => groupIds.includes(group.id)).flatMap((group) => group.students.map((student) => student.email)),
  );
}

function toggleSelection(values: string[], value: string, checked: boolean) {
  return checked ? [...new Set([...values, value])] : values.filter((entry) => entry !== value);
}

export function StudentPicker({ groups, initialEmails = [] }: { groups: GroupOptions; initialEmails?: string[] }) {
  const [query, setQuery] = useState("");
  const [selectedEmails, setSelectedEmails] = useState(() => [...normalizeStudentEmails(initialEmails)]);
  const [selectedGroups, setSelectedGroups] = useState<string[]>([]);
  const [manualEmails, setManualEmails] = useState("");
  const [visibleCount, setVisibleCount] = useState(resultsPerPage);
  const searchInput = useRef<HTMLInputElement>(null);
  const emailInput = useRef<HTMLTextAreaElement>(null);
  const resultsList = useRef<HTMLUListElement>(null);
  const nextResultIndex = useRef<number | null>(null);
  const { studentsByEmail, searchableStudents } = useMemo(() => {
    const studentsByEmail = new Map<string, GroupStudent>();
    for (const group of groups.data ?? []) {
      for (const student of group.students) studentsByEmail.set(student.email.toLowerCase(), student);
    }
    const searchableStudents = [...studentsByEmail.entries()]
      .sort(([, first], [, second]) => first.name.localeCompare(second.name, "tr") || first.email.localeCompare(second.email))
      .map(([email, student]) => ({ email, student, nameSearch: searchText(student.name), emailSearch: searchText(email) }));
    return { studentsByEmail, searchableStudents };
  }, [groups.data]);

  const search = searchText(query.trim());
  const matches = searchableStudents.filter(({ nameSearch, emailSearch }) => nameSearch.includes(search) || emailSearch.includes(search));
  const typedEmails = normalizeStudentEmails(studentEmailAddresses(manualEmails));
  const assignedByGroup = groupStudentEmails(groups.data ?? [], selectedGroups);
  const selectedIndividually = new Set(selectedEmails);
  const assignedEmails = new Set([...selectedEmails, ...typedEmails, ...assignedByGroup]);
  const total = assignedEmails.size;
  const availableSlots = Math.max(0, maximumExamStudents - total);
  const selectableMatches = matches.filter(({ email }) => !assignedEmails.has(email));
  const removableMatches = new Set(matches.filter(({ email }) => selectedIndividually.has(email) &&
    !assignedByGroup.has(email) && !typedEmails.has(email)).map(({ email }) => email));
  const bulkSelectionExceedsLimit = selectableMatches.length > availableSlots;

  useEffect(() => {
    if (nextResultIndex.current === null) return;
    const row = resultsList.current?.children.item(nextResultIndex.current);
    nextResultIndex.current = null;
    if (row instanceof HTMLElement) {
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: "nearest" });
    }
  }, [visibleCount]);

  return (
    <fieldset className="form-grid student-picker">
      <legend>Öğrenci atama</legend>
      <p className="student-picker-count" role="status">{total} / {maximumExamStudents} öğrenci seçildi</p>
      {total > maximumExamStudents && <p className="inline-alert">Bir sınava en fazla {maximumExamStudents} öğrenci atayabilirsiniz.</p>}
      {groups.data ? (
        <>
          {studentsByEmail.size > 0 && (
            <>
              <label className="field">
                <span>Öğrenci ara</span>
                <Input ref={searchInput} type="search" value={query} onChange={(event) => {
                  setQuery(event.target.value);
                  setVisibleCount(resultsPerPage);
                }}
                  onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }}
                  placeholder="Ad veya e-posta" autoComplete="off" />
                <small className="muted">Arama, gruplarınızdaki öğrencileri gösterir.</small>
              </label>
              {matches.length > 0 ? (
                <>
                  <div className="student-picker-actions">
                    <p className="muted" role="status">{matches.length} öğrenci bulundu</p>
                    <div className="button-row">
                      <Button variant="outline" size="compact" disabled={selectableMatches.length === 0 || bulkSelectionExceedsLimit}
                        onClick={() => {
                          setSelectedEmails((current) => [...new Set([...current, ...selectableMatches.map(({ email }) => email)])]);
                          searchInput.current?.focus();
                        }}>
                        Eşleşenleri seç ({selectableMatches.length})
                      </Button>
                      {removableMatches.size > 0 && (
                        <Button variant="ghost" size="compact" onClick={() => {
                          setSelectedEmails((current) => current.filter((email) => !removableMatches.has(email)));
                          searchInput.current?.focus();
                        }}>Eşleşen seçimleri kaldır</Button>
                      )}
                    </div>
                  </div>
                  {bulkSelectionExceedsLimit && (
                    <p className="muted student-picker-hint">
                      {availableSlots > 0 ? `${availableSlots} öğrenci daha ekleyebilirsiniz. Toplu seçim için aramayı daraltın.`
                        : "Öğrenci sınırına ulaştınız. Yeni öğrenci eklemek için bir seçimi kaldırın."}
                    </p>
                  )}
                  <ul ref={resultsList} className="student-picker-results" aria-label="Gruplarınızdaki öğrenciler">
                    {matches.slice(0, visibleCount).map(({ email, student }) => {
                      const inGroup = assignedByGroup.has(email);
                      const typed = typedEmails.has(email);
                      const checked = assignedEmails.has(email);
                      return (
                        <li key={email} tabIndex={-1}>
                          <label>
                            <input type="checkbox" checked={checked}
                              disabled={inGroup || typed || (!checked && availableSlots === 0)}
                              onChange={(event) => {
                                const selected = event.target.checked;
                                setSelectedEmails((current) => toggleSelection(current, email, selected));
                              }} />
                            <span><strong>{student.name}</strong><small>{student.email}</small></span>
                            {inGroup || typed ? <small>{inGroup ? "Gruptan eklendi" : "E-posta listesinde"}</small> : null}
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                  {matches.length > visibleCount && (
                    <Button className="justify-self-start" variant="outline" size="compact"
                      onClick={() => {
                        nextResultIndex.current = visibleCount;
                        setVisibleCount((count) => count + resultsPerPage);
                      }}>
                      {Math.min(resultsPerPage, matches.length - visibleCount)} öğrenci daha göster
                    </Button>
                  )}
                </>
              ) : <p className="muted" role="status">Eşleşen öğrenci bulunamadı.</p>}
            </>
          )}
          {groups.data.length > 0 && (
            <fieldset className="group-choices">
              <legend>Öğrenci grupları</legend>
              <small>Seçilen grubun mevcut üyeleri sınava eklenir.</small>
              {groups.data.map((group) => {
                const checked = selectedGroups.includes(group.id);
                const addedCount = new Set(group.students.map(({ email }) => email.toLowerCase())
                  .filter((email) => !assignedEmails.has(email))).size;
                const overLimit = !checked && addedCount > availableSlots;
                return (
                  <label key={group.id}>
                    <input type="checkbox" name="groupIds" value={group.id} checked={checked}
                      disabled={group.students.length === 0 || overLimit}
                      onChange={(event) => {
                        const selected = event.target.checked;
                        setSelectedGroups((current) => toggleSelection(current, group.id, selected));
                      }} />
                    <span>{group.id.startsWith("class-") && <strong>Sınıf · </strong>}{group.name} <small>({group.students.length} öğrenci)</small>
                      {overLimit && <small className="block">Bu grup atama sınırını aşıyor.</small>}
                    </span>
                  </label>
                );
              })}
            </fieldset>
          )}
        </>
      ) : <RequestFeedback {...groups} />}
      <label className="field">
        <span>Öğrenci e-posta adresleri</span>
        <textarea ref={emailInput} name="studentEmails" rows={2} maxLength={26_000} value={manualEmails}
          onChange={(event) => setManualEmails(event.target.value)} />
        <small className="muted">Grup dışında kalan öğrenci adreslerini virgülle ayırarak veya alt alta yazın.</small>
      </label>
      {selectedEmails.length > 0 && (
        <ul className="student-picker-selected" aria-label="Tek tek seçilen öğrenciler">
          {selectedEmails.map((email) => (
            <li key={email}>
              <span>{studentsByEmail.get(email)?.name ?? email}</span>
              <Button variant="outline" size="compact" aria-label={`${email} seçimini kaldır`}
                onClick={() => {
                  setSelectedEmails((current) => toggleSelection(current, email, false));
                  (searchInput.current ?? emailInput.current)?.focus();
                }}>Kaldır</Button>
              <input type="hidden" name="selectedStudentEmails" value={email} />
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}
