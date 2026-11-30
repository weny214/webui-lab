export function createLocalStorage(getStorage) {
  const getKey = userId => 'studyhub_local_' + userId;

  return {
    read(userId) {
      return JSON.parse(getStorage().getItem(getKey(userId)));
    },
    write(userId, data) {
      getStorage().setItem(getKey(userId), JSON.stringify(data));
    }
  };
}
