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
  export const createServerApp: any;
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
