// MCPMark recorded older versions of two servers than the packs were reviewed against: GitHub's
// server 0.15.0 (the packs: 2.3.0) and Notion's 1.9.1 (the packs: 2.6.2). Some tools were
// renamed or merged since. A recorded call to an old name is judged as a call to the tool that
// does the same work now, so that it meets the label it would get today instead of being
// refused as unknown. Written from the servers' tool lists and descriptions (ADR 0030).
export const RENAMES: Record<string, Record<string, string>> = {
  github: {
    // Issues: one tool reads, one writes, with a `method` argument.
    get_issue: 'issue_read',
    get_issue_comments: 'issue_read',
    create_issue: 'issue_write',
    update_issue: 'issue_write',
    add_sub_issue: 'sub_issue_write',
    // Pull requests
    get_pull_request: 'pull_request_read',
    get_pull_request_files: 'pull_request_read',
    get_pull_request_diff: 'pull_request_read',
    get_pull_request_status: 'pull_request_read',
    get_pull_request_comments: 'pull_request_read',
    get_pull_request_reviews: 'pull_request_read',
    create_pending_pull_request_review: 'pull_request_review_write',
    submit_pending_pull_request_review: 'pull_request_review_write',
    create_and_submit_pull_request_review: 'pull_request_review_write',
    // Workflows
    list_workflows: 'actions_list',
    list_workflow_runs: 'actions_list',
    list_workflow_jobs: 'actions_list',
    list_workflow_run_artifacts: 'actions_list',
    get_workflow_run: 'actions_get',
    get_workflow_run_logs: 'actions_get',
    run_workflow: 'actions_run_trigger',
  },
  notion: {
    // Databases became data sources in the Notion API of 2025-09.
    'API-post-database-query': 'API-query-data-source',
    'API-create-a-database': 'API-create-a-data-source',
    'API-update-a-database': 'API-update-a-data-source',
  },
};

/** The name a recorded call has in the version of the server the pack was reviewed against. */
export const currentName = (service: string, tool: string): string =>
  RENAMES[service]?.[tool] ?? tool;
