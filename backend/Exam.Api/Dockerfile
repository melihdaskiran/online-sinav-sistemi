FROM mcr.microsoft.com/dotnet/sdk:10.0-noble AS build
WORKDIR /src
COPY Exam.Api.csproj ./
RUN dotnet restore Exam.Api.csproj
COPY . ./
RUN dotnet publish Exam.Api.csproj -c Release --no-restore -o /publish

FROM mcr.microsoft.com/dotnet/aspnet:10.0-noble
WORKDIR /app
ENV ASPNETCORE_URLS=http://127.0.0.1:5000 \
    ExamSecurity__DataProtectionKeyPath=/var/lib/exam/keys
RUN install -d -m 0700 -o app -g app /var/lib/exam/keys
COPY --from=build /publish ./
COPY --chmod=0555 docker-entrypoint.sh /usr/local/bin/exam-api
USER app
HEALTHCHECK --interval=5s --timeout=3s --start-period=10s --retries=12 \
    CMD ["bash", "-ec", "exec 3<>/dev/tcp/127.0.0.1/5000; printf 'GET /api/health HTTP/1.1\\r\\nHost: localhost\\r\\nConnection: close\\r\\n\\r\\n' >&3; IFS= read -r status <&3; [[ \"$status\" == 'HTTP/1.1 200 '* ]]"]
ENTRYPOINT ["/usr/local/bin/exam-api"]
