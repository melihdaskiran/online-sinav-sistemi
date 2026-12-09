using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;

namespace Exam.Api;

[Authorize(Policy = ExamRoles.Instructor)]
internal sealed class ExamLiveHub(ExamLiveUpdates updates) : Hub
{
    public async Task WatchExam(string examId)
    {
        var connectionId = Context.ConnectionId;
        updates.Unwatch(connectionId);

        var userId = Context.User?.FindFirstValue(ClaimTypes.NameIdentifier);
        var loginSessionId = Context.User?.FindFirstValue("login_session");
        if (examId is not { Length: >= 1 and <= 100 } || userId is null || loginSessionId is null ||
            !await updates.WatchAsync(connectionId, examId, userId, loginSessionId, Context.ConnectionAborted))
        {
            throw new HubException("Sınav bulunamadı veya canlı izleme yetkisi yok.");
        }
    }

    public void UnwatchExam() => updates.Unwatch(Context.ConnectionId);

    public override Task OnDisconnectedAsync(Exception? exception)
    {
        updates.Unwatch(Context.ConnectionId);
        return base.OnDisconnectedAsync(exception);
    }
}
