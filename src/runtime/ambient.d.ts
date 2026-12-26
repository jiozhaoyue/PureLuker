declare module '../../../.upstream/*' {
  const mod: any;
  export default mod;
  export const initConfig: any;
  export const setGlobalExtensionsDirectory: any;
  export const setServerPluginsDirectory: any;
  export const setBackupsDirectory: any;
  export const initUserStorage: any;
  export const ensurePublicDirectoriesExist: any;
  export const initStorage: any;
  export const getUserDirectories: any;
  export const getUserDirectoriesList: any;
  export const checkForNewContent: any;
  export const createServerApp: any;
  export const PUBLIC_DIRECTORIES: any;
  export const setupPrivateEndpoints: any;
  export const getInstallDirectoryNameFromUrl: any;
  export const getGitHubRepository: any;
  export const detectNpmGlobalPrefix: any;
  export const resolveGitRemoteAndDefaultBranch: any;
  export const compareSemver: any;
  export const isUpdateCheckDisabled: any;
  export const guardAbortedFetch: any;
  export const redactText: any;
  export const getVersion: any;
}
declare module '../../../.upstream-sillytavern/*' {
  const mod: any;
  export default mod;
  export const initConfig: any;
  export const UPLOADS_DIRECTORY: any;
  export const initUserStorage: any;
  export const ensurePublicDirectoriesExist: any;
  export const getUserDirectories: any;
  export const getUserDirectoriesList: any;
  export const checkForNewContent: any;
  export const forwardRouteRejections: any;
  export const getCookieSessionName: any;
  export const getSessionCookieAge: any;
  export const getCookieSecret: any;
  export const setUserDataMiddleware: any;
  export const router: any;
  export const requireLoginMiddleware: any;
  export const getUploadMiddleware: any;
  export const removeUploadWhenDone: any;
  export const getVersion: any;
  export const redirectDeprecatedEndpoints: any;
  export const setupPrivateEndpoints: any;
  export const routeErrorMiddleware: any;
  export const init: any;
}
declare module 'express' {
  const express: any;
  export default express;
}
declare module 'body-parser' {
  const bodyParser: any;
  export default bodyParser;
}
declare module 'cookie-session' {
  const cookieSession: any;
  export default cookieSession;
}
declare module 'node-persist' {
  const storage: any;
  export default storage;
}
declare module 'node-fetch' {
  const fetch: any;
  export default fetch;
}
