export type CourseTopic = { id: string; name: string };
export type Course = { id: string; name: string; topics: CourseTopic[] };

export function catalogTopics(courses: Course[]) {
  return courses.flatMap((course) => course.topics.map((topic) => ({
    id: topic.id,
    label: `${course.name} · ${topic.name}`,
  }))).sort((first, second) => first.label.localeCompare(second.label, "tr"));
}
