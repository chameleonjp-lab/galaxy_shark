"""Test the actual extra-key validation loop without executing the build or reading translations."""
import ast
from pathlib import Path
import unittest

ROOT = Path(__file__).with_name('build.py')
def loop_source():
    tree = ast.parse(ROOT.read_text(encoding='utf-8'))
    matches = []
    for parent in ast.walk(tree):
        body = getattr(parent, 'body', None)
        if not isinstance(body, list):
            continue
        for i, node in enumerate(body):
            if (isinstance(node, ast.For) and isinstance(node.target, ast.Name)
                    and node.target.id == 'k' and isinstance(node.iter, ast.Name)
                    and node.iter.id == 'rows'):
                left = body[i-1] if i else None
                if isinstance(left, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'key_lookup' for t in left.targets):
                    matches.append([left, node])
                else:
                    matches.append([node])
    if len(matches) != 1:
        raise AssertionError('expected a unique extra-key validation loop')
    return compile(ast.Module(body=matches[0], type_ignores=[]), str(ROOT), 'exec')

def check(keys, rows):
    scope={'keys':keys, 'rows':rows, 'errors':['preexisting']}
    exec(loop_source(), scope)
    return scope

class ExtraKeys(unittest.TestCase):
    def test_duplicate_key_list_preserves_order_and_uses_set(self):
        keys=['A','A','B','日本語'];rows={'B':0,'C':0,'A':0,'D':0,'日本語':0}
        scope=check(keys,rows)
        self.assertEqual([s.split(': ')[-1] for s in scope['errors'][1:]],['C','D'])
        self.assertEqual(keys,['A','A','B','日本語'])
        self.assertEqual(list(rows),['B','C','A','D','日本語'])
        self.assertEqual(scope.get('key_lookup'),{'A','B','日本語'})
    def test_malformed_shapes_keep_old_membership(self):
        for keys,rows,expected in [('ab',{'ab':0,'z':0},['z']), ({'x':0},{'x':0,'y':0},['y']), ([[],0,'a'],{'a':0,'b':0},['b'])]:
            scope=check(keys,rows)
            self.assertEqual([s.split(': ')[-1] for s in scope['errors'][1:]],expected)
            self.assertIs(scope.get('key_lookup',keys),keys)
    def test_diagnostic_truncation_and_unicode(self):
        scope=check(['é'],{'e\u0301':0,'x'*80:0})
        self.assertEqual([s.split(': ')[-1] for s in scope['errors'][1:]], ['e\u0301','x'*60])
    def test_non_object_rows_fallback(self):
        keys=['a'];rows=['a','b'];scope=check(keys,rows)
        self.assertEqual([s.split(': ')[-1] for s in scope['errors'][1:]],['b'])
        self.assertIs(scope.get('key_lookup',keys),keys)
if __name__=='__main__':
    unittest.main(verbosity=2)
