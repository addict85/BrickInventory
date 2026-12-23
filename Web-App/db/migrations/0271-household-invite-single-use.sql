-- A household code is used up by the join that claims it: the claim and the link share one transaction, so a
-- refusal rolls the claim back by itself. A function that frees a used code would only reopen it to a second join.
DROP FUNCTION IF EXISTS sys_household_invite_release(text);
