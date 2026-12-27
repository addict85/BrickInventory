/** Administration inside the account area; the rest of the area reaches it only through here. */
export { createAccountAdmin, type AccountAdminServices } from './area';
export {
  removeAccountByAdmin,
  approveLoginByLink,
  cancelTakeoverByLink,
  lockByLink,
  revertEmailByLink,
  runDueTakeovers,
} from './adminActions';
