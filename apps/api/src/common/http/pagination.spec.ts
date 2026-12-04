import { pageArgs, paginated } from './pagination';

describe('pagination helpers', () => {
  it('computes skip/take', () => {
    expect(pageArgs({ page: 1, pageSize: 20 })).toEqual({ skip: 0, take: 20 });
    expect(pageArgs({ page: 3, pageSize: 10 })).toEqual({ skip: 20, take: 10 });
  });
  it('wraps items with paging metadata', () => {
    expect(paginated(['a'], 41, { page: 2, pageSize: 20 })).toEqual({
      items: ['a'],
      page: 2,
      pageSize: 20,
      total: 41,
    });
  });
});
