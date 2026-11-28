# HTTP 请求说明

`server/scripts/main.js` 启动的服务器同时提供静态资源和 JSON API。本文只说明资源请求以外的 API。路径和部分参数由 `server/config/auth.json` 配置。

除特别注明外，API 的 JSON 响应使用 `application/json; charset=utf-8`。浏览器会自动携带 HttpOnly Cookie；其他客户端可以在请求头中发送 `Authorization: Bearer <Token>`。

## 登录与会话

### `POST /api/login`

以用户名登录。用户不存在时会创建普通用户。登录时会清理该用户名下已经过期的 Token，再签发新的 Token，并通过 `Set-Cookie` 设置浏览器 Cookie。

请求体：

```json
{"username":"alice"}
```

成功响应包含 `userId` 和 `username`。Token 放在 HttpOnly Cookie 中，不会写入 JSON 响应体。

### `POST /api/login/verify`

验证 Cookie 或 Bearer Token。成功时返回 `valid: true`，以及用户 ID、用户名、身份和资料摘要；没有 Token 时返回 `valid: false`。Token 已过期或无法找到时返回 HTTP 401 和过期错误。

### `POST /api/login/logout`

删除当前 Token 对应的会话，并通过 `Set-Cookie` 清除浏览器 Cookie。Bearer Token 客户端也可调用此接口撤销当前 Token。

### `POST /api/manager/login`

登录管理界面。请求体与普通登录相同。若请求携带有效 Token，则复用该 Token；没有 Token 或 Token 已过期时签发新 Token。指定用户名会被提升为超级管理员。

## 个人资料

以下接口需要有效的 Cookie 或 Bearer Token。

### `GET /api/profile`

读取当前 Token 对应用户的资料，包括用户名、身份、昵称、性别、个性签名和头像相对路径。

### `PATCH /api/profile`

更新昵称、性别和个性签名。用户名不可修改；性别当前支持 `女`、`男`、`其他`。

请求体：

```json
{"nickname":"Alice","gender":"女","bio":"你好"}
```

### `POST /api/profile/avatar`

使用 `multipart/form-data` 上传头像，文件字段名为 `avatar`。支持 JPEG、PNG、WebP，上传请求总大小上限为 5 MB。服务端按用户名保存文件，更新数据库中的头像路径，并删除旧头像文件。

## 管理员 API

除管理员登录外，下列接口均要求当前 Token 对应身份为超级管理员。身份不足时返回 HTTP 403；Token 过期或无效时返回 HTTP 401。

### `GET /api/manager/users`

列出用户及其资料字段，供管理界面显示用户列表。

### `GET /api/manager/users/{userId}/profile`

按用户 ID 读取指定用户资料，供只读用户资料页面使用。用户不存在时返回 HTTP 404。

### `DELETE /api/manager/users/{userId}`

删除指定用户及其全部登录 Token。

### `POST /api/manager/users/{userId}/clear-tokens`

撤销指定用户的全部 Token，但保留用户资料。

### `POST /api/manager/reset-database`

清空并重新初始化用户和登录会话数据库。此操作会移除所有用户及 Token。

### `POST /api/manager/shutdown`

停止 HTTP 服务器监听，并启动停机生命周期通知。当前尚未为各管理器注册实际的数据清理逻辑。

## 过期 Token 与错误响应

携带已过期或数据库中不存在的 Token 时，API 返回 HTTP 401 和配置的过期错误。浏览器 API 客户端会先提示错误，再跳转到相应登录页；浏览器直接请求受保护页面时，服务器会重定向到登录页。静态非页面资源请求不会因过期 Token 而改为返回 401。

请求方法不匹配时返回 HTTP 405。JSON 请求体格式错误或个人资料无效时返回 HTTP 400。登录过期时间、路由、状态码和部分错误消息分别配置在 `auth.json` 与 `main.json` 中。
