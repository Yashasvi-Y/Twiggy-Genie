export function isolatedTestMongoUri(
  suite: string,
  dedicatedEnvironmentVariable: string,
  defaultUri: string
): string {
  const dedicatedUri = process.env[dedicatedEnvironmentVariable];
  if (dedicatedUri) return dedicatedUri;

  const sharedTestUri = process.env.TEST_MONGODB_URI;
  if (!sharedTestUri) return defaultUri;

  const uri = new URL(sharedTestUri);
  const databaseName = decodeURIComponent(
    uri.pathname.replace(/^\/+/, "").split("/")[0] ?? ""
  );
  if (!databaseName) {
    throw new Error("TEST_MONGODB_URI must include a database name.");
  }
  uri.pathname = `/${databaseName}_${suite}_test`;
  return uri.toString();
}
