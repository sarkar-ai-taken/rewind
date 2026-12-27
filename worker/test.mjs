import {strict as assert} from 'node:assert';
import {validate, issue} from './index.mjs';

const search = {query:'Pike Place', outcome:'found', photoCount:0, email:'omit@example.org', lat:42};
assert.equal(validate('/search', {...search, photoCount:-1}), null);
assert.equal(validate('/email', {email:'bad'}), null);
assert.equal(validate('/other', search), null);
const result = JSON.parse(issue(validate('/search', search)).body);
assert.deepEqual(Object.keys(result), ['timestamp','query','outcome','photoCount']);
assert.equal(result.photoCount, 0);
assert.deepEqual(JSON.parse(issue(validate('/email', search)).body), {email:search.email});
console.log('Local relay validation and record separation passed');
