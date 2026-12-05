import type { HtmlEscapedString } from "hono/utils/html";
import type { UsageProfile, UsageReport } from "../insights/usage-report.ts";
import type { RenderedContent } from "../shell/document.tsx";
import { Card, EmptyState, Meta, SectionTitle, Stat, Table, VStack } from "../ui/components.tsx";
import { renderAdminPage } from "./admin-layout.tsx";
function DaysTable(props: {
  days: UsageReport["days"];
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  return (
    <Table dense label="AI usage by day">
      <table>
        <thead>
          <tr>
            <th>Day</th>
            <th>Tokens</th>
            <th>Calls</th>
            <th>Failed</th>
          </tr>
        </thead>
        <tbody>
          {props.days.map((day) => (
            <tr>
              <td>{day.day}</td>
              <td>{day.tokens}</td>
              <td>{day.calls}</td>
              <td>{day.failed}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Table>
  );
}

/** A profile's provider and model, with its thinking and image settings when it has them. */
export function ProfileModel(props: {
  info: UsageProfile["configured"];
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { info } = props;
  if (info === null) {
    return <Meta as="span">not configured</Meta>;
  }
  const details = [
    info.thinking === undefined ? undefined : `thinking: ${info.thinking}`,
    info.images === "off" ? "images: off" : `images: ${info.imageModel ?? "on"}`,
  ].filter((part): part is string => part !== undefined);
  return (
    <>
      <Meta as="span" mono>
        {info.model}
      </Meta>
      <Meta as="div">{details.join(" · ")}</Meta>
    </>
  );
}

function ProfilesTable(props: {
  profiles: UsageReport["profiles"];
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  return (
    <Table dense label="AI usage by profile">
      <table>
        <thead>
          <tr>
            <th>Profile</th>
            <th>Model</th>
            <th>Tokens</th>
            <th>Calls</th>
          </tr>
        </thead>
        <tbody>
          {props.profiles.map((profile) => (
            <tr>
              <td>{profile.profile}</td>
              <td>
                <ProfileModel info={profile.configured} />
              </td>
              <td>{profile.tokens}</td>
              <td>{profile.calls}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Table>
  );
}

/** Site-admin System → AI usage page: today's budget position and the last days by profile. */
export function renderAdminAiPage(report: UsageReport): RenderedContent {
  const cap = report.dailyTokens;
  const today =
    cap === null ? `${report.todayTokens} tokens` : `${report.todayTokens} / ${cap} tokens`;
  return renderAdminPage(
    "ai",
    <VStack gap="lg">
      <Card>
        <Stat label="Today" value={today} />
      </Card>
      {report.days.length === 0 ? (
        <EmptyState
          title="No usage yet"
          description="AI calls appear here after the first insight runs."
        />
      ) : (
        <>
          <Card>
            <SectionTitle>By day</SectionTitle>
            <DaysTable days={report.days} />
          </Card>
          <Card>
            <SectionTitle>By profile</SectionTitle>
            <ProfilesTable profiles={report.profiles} />
          </Card>
          <Meta>
            Rows older than 90 days are purged. Failed calls the provider billed still count.
          </Meta>
        </>
      )}
    </VStack>,
    {
      description:
        "Tokens counted toward the daily budget (UTC days). Visible to site admins only.",
    },
  );
}
