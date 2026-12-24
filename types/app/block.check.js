// @ts-check
// A component script as a server framework hands it to a checker: the
// runtime's own script function, `(pp, server) => …`, with the page's
// contracts as type arguments and the script body unchanged inside it.
// Checked against dist/pp.d.ts under both configurations in this folder
// (`npm run typecheck`). Every line marked @ts-expect-error must stay an
// error; every other line is ordinary application code and must stay clean
// with no annotation of its own.

/** @typedef {{ id: number; name: string; quota: number }} User */
/**
 * @typedef {{
 *   list_users: { payload: { query?: string }, response: User[] },
 *   save_user: { payload: { id: number, name: string }, response: User },
 * }} Rpcs
 */
/**
 * @typedef {{
 *   presence: { args: { room: string }, send: { typing: boolean }, receive: { online: number } },
 * }} Sockets
 */

/**
 * @param {PulsePoint.ComponentRuntime<{ kind: string, onPick: (id: number) => void }, Rpcs, Sockets>} pp
 * @param {[User[], number]} server
 */
export async function block(pp, server) {
  const [users, setUsers] = pp.state(server[0]);
  const [limit, setLimit] = pp.state(server[1]);
  const [query, setQuery] = pp.state("");
  const [busy, setBusy] = pp.state(false);
  // A list's element may be missing; this one is known to be there.
  const user = /** @type {User} */ (users[0]);

  // Empty starts are open: whatever they are given later is not an error.
  const [editing, setEditing] = pp.state(null);
  const [matches, setMatches] = pp.state([]);
  const [errors, setErrors] = pp.state({});
  const input = pp.ref(null);
  const timer = pp.ref(0);
  setEditing(user);
  setEditing(null);
  setMatches(users.filter((user) => user.name.includes(query)));
  setErrors({ name: ["Required"] });
  input.current?.focus();
  timer.current = window.setTimeout(() => setBusy(false), limit);
  void [editing, matches, errors, busy];

  // A ref that starts from a value is never null.
  const press = pp.ref({ timer: 0, moved: false });
  window.clearTimeout(press.current.timer);
  press.current.moved = true;
  // @ts-expect-error a value ref keeps its shape.
  press.current.timre;
  const canvas = pp.ref(/** @type {HTMLCanvasElement | null} */ (null));
  // @ts-expect-error a typed empty ref may be null.
  canvas.current.width;

  // A field that starts empty is open too; the fields beside it keep their types.
  const [inbox, setInbox] = pp.state({ items: [], picked: null, unread: 0 });
  setInbox({ items: users, picked: user, unread: inbox.unread + 1 });
  inbox.items.map((item) => item.name);
  inbox.picked.name;
  // @ts-expect-error a field that starts from a number is a number.
  setInbox({ items: users, picked: null, unread: "1" });
  // @ts-expect-error a state has only the fields it started with.
  inbox.unraed;
  const drag = pp.ref({ timer: 0, over: null });
  drag.current.over = user;
  // @ts-expect-error a ref's number field stays a number.
  drag.current.timer = "soon";
  // A value with no empty field is itself, under its own name.
  /** @type {User} */
  const sameUser = pp.state(user)[0];
  void sameUser;

  // A cast closes an empty start.
  const [picked, setPicked] = pp.state(/** @type {User | null} */ (null));
  setPicked(user);
  // @ts-expect-error a typed null state may be null.
  picked.name;
  // @ts-expect-error a typed null state keeps its shape.
  setPicked({ id: 1 });

  // Values keep their types.
  // @ts-expect-error a string state is not given a number.
  setQuery(5);
  // @ts-expect-error a number state is not given a string.
  setLimit("10");
  // @ts-expect-error a server value has only its own fields.
  user.nmae;
  // @ts-expect-error a number is not text.
  limit.trim();

  // What a script builds keeps the shape it was built with.
  const rows = users.map((user) => ({ ...user, open: false }));
  rows[0]?.open;
  // @ts-expect-error a built row has only the fields it was built with.
  rows[0].opne;

  // The page's rpcs.
  const saved = await pp.rpc("save_user", { id: user.id, name: query });
  setUsers([saved]);
  // @ts-expect-error the response has only its own fields.
  saved.nmae;
  // @ts-expect-error an rpc the page does not declare.
  await pp.rpc("save_usre", { id: 1, name: query });
  // @ts-expect-error a payload value of the wrong type.
  await pp.rpc("save_user", { id: query, name: query });
  // @ts-expect-error a required parameter is missing.
  await pp.rpc("save_user", { id: 1 });
  setUsers(await pp.rpc("list_users"));
  // @ts-expect-error a state of users is not given one user.
  setUsers(await pp.rpc("save_user", { id: 1, name: query }));

  // A result keeps its type through a helper of the script's own.
  /** @template T @param {() => Promise<T>} request */
  async function act(request) {
    setBusy(true);
    try {
      return await request();
    } finally {
      setBusy(false);
    }
  }
  const viaHelper = await act(() => pp.rpc("save_user", { id: 1, name: query }));
  // @ts-expect-error the helper hands back the same response.
  viaHelper.nmae;

  // A form's fields are the server's to check.
  /** @param {SubmitEvent & { currentTarget: HTMLFormElement }} event */
  async function submit(event) {
    await pp.rpc("save_user", Object.fromEntries(new FormData(event.currentTarget)));
  }
  void submit;

  // Props and the runtime itself.
  pp.props.onPick(user.id);
  // @ts-expect-error a prop the component does not take.
  pp.props.knd;
  // @ts-expect-error a callback prop keeps its argument type.
  pp.props.onPick(query);
  // @ts-expect-error the runtime has only the members it names.
  pp.native;
  // @ts-expect-error a hook that does not exist.
  pp.sate(0);

  // The page's sockets.
  const presence = pp.socket("presence", { room: "lobby" }, {
    onMessage(message) {
      setLimit(message.online);
      // @ts-expect-error a message has only its own fields.
      message.onlnie;
    },
  });
  presence.send({ typing: true });
  // @ts-expect-error a frame of the wrong shape.
  presence.send({ typing: "yes" });

  // A failed call.
  try {
    await pp.rpc("list_users");
  } catch (failure) {
    const error = /** @type {PulsePoint.RuntimeRpcError} */ (failure);
    setErrors(error.errors);
    // @ts-expect-error field messages are lists of text.
    error.errors.name.toFixed();
  }
}
