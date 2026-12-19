// jsdom ships no types and @types/jsdom is no dependency: the tests use it as untyped JavaScript,
// as helpers/ui.js does through its path. Declared here so noImplicitAny names the choice once.
declare module 'jsdom';
