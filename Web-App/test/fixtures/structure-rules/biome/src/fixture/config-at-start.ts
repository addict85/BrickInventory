import { config } from '../infra/config';

export const port = () => config().port;
