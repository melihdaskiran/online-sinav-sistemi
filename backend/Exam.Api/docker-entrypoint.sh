#!/bin/sh
set -eu

# Quote the password as a single Npgsql connection-string value, preserving whitespace.
password=$(printf '%s.' "${EXAM_DB_PASSWORD:?Set EXAM_DB_PASSWORD}" | sed 's/"/""/g')
export ConnectionStrings__ExamDatabase="Host=db;Port=5432;Database=exam;Username=exam;Password=\"${password%.}\""
unset EXAM_DB_PASSWORD password
exec dotnet Exam.Api.dll
