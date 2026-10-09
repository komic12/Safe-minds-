package com.saferminds.app.data.remote

import okhttp3.ConnectionPool
import okhttp3.OkHttpClient
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import java.util.concurrent.TimeUnit

object AnalysisProxyClient {
    fun create(baseUrl: String): AnalysisProxyApi {
        require(baseUrl.startsWith("https://")) { "The analysis proxy must use HTTPS." }
        require(baseUrl.endsWith('/')) { "The analysis proxy base URL must end with /." }

        val httpClient = OkHttpClient.Builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(20, TimeUnit.SECONDS)
            .writeTimeout(20, TimeUnit.SECONDS)
            .callTimeout(30, TimeUnit.SECONDS)
            .connectionPool(ConnectionPool(maxIdleConnections = 2, keepAliveDuration = 5, timeUnit = TimeUnit.MINUTES))
            // Intentionally no HttpLoggingInterceptor: message bodies must never enter logs.
            .build()

        return Retrofit.Builder()
            .baseUrl(baseUrl)
            .client(httpClient)
            .addConverterFactory(GsonConverterFactory.create())
            .build()
            .create(AnalysisProxyApi::class.java)
    }
}
