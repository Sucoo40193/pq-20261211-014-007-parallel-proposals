export class RequestFailure extends Error {
  constructor(response, result) {
    super(result.message);
    this.status = response.status;
    this.code = result.code;
    this.details = result.details;
  }
}

export async function request(address, options) {
  const response = await fetch('/api/' + address, options);
  const data = await response.json();
  if (!response.ok) throw new RequestFailure(response, data);
  return data;
}

export function command(action, id, input) {
  return request('draft/' + action, {
    method: 'POST',
    headers: {'content-type': 'application/json', 'x-edit': id},
    body: JSON.stringify(input),
  });
}
